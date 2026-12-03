import { and, asc, desc, eq, gte, inArray, max } from "drizzle-orm";
import { db } from "../db";
import {
  draftOrderItems,
  draftOrders,
  menuCategories,
  menuItemModifierGroups,
  menuItems,
  modifierGroups,
  modifierOptions,
  orderItems,
  orders,
  payments,
  type ModifierSnapshot,
} from "../db/schema";
import { env } from "../config/env";
import type { OrderType } from "../utils/constants";
import {
  formatQueueNumber,
  generateDraftCode,
  generateOrderNumber,
  getStartOfLocalDay,
  normalizeDraftCode,
} from "../utils/common";
import { calculateTotals, getCafeSettingsRow } from "./pricing.service";
import { generateQrDataUrl, generateQrSvg } from "./qr.service";
import {
  createMidtransQrisCharge,
  fetchMidtransTransactionStatus,
  isMidtransConfigured,
} from "./midtrans.service";
import {
  buildDualOrderOutputs,
  dispatchOptionalEscPosPrint,
  type DualOrderOutputs,
} from "./printer.service";

export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string
  ) {
    super(message);
  }
}

export interface DraftItemInput {
  menuItemId: string;
  quantity: number;
  selectedOptionIds: string[];
  specialInstructions?: string | null;
}

export interface CreateDraftInput {
  orderType: OrderType;
  customerName?: string | null;
  customerNotes?: string | null;
  items: DraftItemInput[];
}

export async function getMenuCatalog() {
  const [settings, categories, items, groups, options, itemGroupLinks] = await Promise.all([
    getCafeSettingsRow(),
    db
      .select()
      .from(menuCategories)
      .where(eq(menuCategories.isActive, true))
      .orderBy(asc(menuCategories.sortOrder), asc(menuCategories.name)),
    db
      .select()
      .from(menuItems)
      .orderBy(asc(menuItems.sortOrder), asc(menuItems.name)),
    db.select().from(modifierGroups),
    db
      .select()
      .from(modifierOptions)
      .orderBy(asc(modifierOptions.sortOrder), asc(modifierOptions.name)),
    db
      .select()
      .from(menuItemModifierGroups)
      .orderBy(asc(menuItemModifierGroups.sortOrder)),
  ]);

  const optionsByGroup = new Map<string, typeof options>();
  for (const opt of options) {
    if (!opt.isAvailable) continue;
    const list = optionsByGroup.get(opt.groupId) ?? [];
    list.push(opt);
    optionsByGroup.set(opt.groupId, list);
  }

  const groupMap = new Map(
    groups.map((g) => [
      g.id,
      {
        id: g.id,
        name: g.name,
        selectionType: g.selectionType,
        isRequired: g.isRequired,
        minSelections: g.minSelections,
        maxSelections: g.maxSelections,
        options: (optionsByGroup.get(g.id) ?? []).map((o) => ({
          id: o.id,
          name: o.name,
          priceDelta: o.priceDelta,
          isDefault: o.isDefault,
        })),
      },
    ])
  );

  const linksByItem = new Map<string, string[]>();
  for (const link of itemGroupLinks) {
    const list = linksByItem.get(link.menuItemId) ?? [];
    list.push(link.modifierGroupId);
    linksByItem.set(link.menuItemId, list);
  }

  const itemsByCategory = new Map<string, Array<Record<string, unknown>>>();
  for (const item of items) {
    const attachedGroupIds = linksByItem.get(item.id) ?? [];
    const attachedGroups = attachedGroupIds
      .map((gid) => groupMap.get(gid))
      .filter((g): g is NonNullable<typeof g> => Boolean(g));

    const list = itemsByCategory.get(item.categoryId) ?? [];
    list.push({
      id: item.id,
      categoryId: item.categoryId,
      sku: item.sku,
      name: item.name,
      description: item.description,
      imageUrl: item.imageUrl,
      basePrice: item.basePrice,
      prepTimeMinutes: item.prepTimeMinutes,
      isAvailable: item.isAvailable,
      availableForDineIn: item.availableForDineIn,
      availableForTakeaway: item.availableForTakeaway,
      modifierGroups: attachedGroups,
    });
    itemsByCategory.set(item.categoryId, list);
  }

  return {
    settings,
    categories: categories.map((cat) => ({
      id: cat.id,
      name: cat.name,
      slug: cat.slug,
      description: cat.description,
      items: itemsByCategory.get(cat.id) ?? [],
    })),
  };
}

async function resolveAndValidateItems(orderType: OrderType, items: DraftItemInput[]) {
  if (items.length === 0) {
    throw new HttpError(400, "Please add at least one menu item to your order.");
  }

  const itemIds = [...new Set(items.map((i) => i.menuItemId))];
  const dbItems = await db.select().from(menuItems).where(inArray(menuItems.id, itemIds));
  const dbItemMap = new Map(dbItems.map((i) => [i.id, i]));

  const links = await db
    .select()
    .from(menuItemModifierGroups)
    .where(inArray(menuItemModifierGroups.menuItemId, itemIds));

  const groupIds = [...new Set(links.map((l) => l.modifierGroupId))];
  const [dbGroups, dbOptions] =
    groupIds.length > 0
      ? await Promise.all([
          db.select().from(modifierGroups).where(inArray(modifierGroups.id, groupIds)),
          db.select().from(modifierOptions).where(inArray(modifierOptions.groupId, groupIds)),
        ])
      : [[], []];

  const groupMap = new Map(dbGroups.map((g) => [g.id, g]));
  const optionMap = new Map(dbOptions.map((o) => [o.id, o]));
  const allowedGroupIdsByItem = new Map<string, Set<string>>();
  for (const link of links) {
    const set = allowedGroupIdsByItem.get(link.menuItemId) ?? new Set<string>();
    set.add(link.modifierGroupId);
    allowedGroupIdsByItem.set(link.menuItemId, set);
  }

  const resolved: Array<{
    menuItemId: string;
    itemNameSnapshot: string;
    unitBasePrice: number;
    quantity: number;
    modifiersSnapshot: ModifierSnapshot[];
    lineTotal: number;
    specialInstructions: string | null;
    sortOrder: number;
  }> = [];

  let subtotalAmount = 0;

  for (let idx = 0; idx < items.length; idx++) {
    const entry = items[idx];
    const dbItem = dbItemMap.get(entry.menuItemId);
    if (!dbItem) {
      throw new HttpError(400, "One or more selected menu items could not be found.");
    }
    if (!dbItem.isAvailable) {
      throw new HttpError(400, `"${dbItem.name}" is currently sold out.`);
    }
    if (orderType === "DINE_IN" && !dbItem.availableForDineIn) {
      throw new HttpError(400, `"${dbItem.name}" is only available for Take-Away.`);
    }
    if (orderType === "TAKEAWAY" && !dbItem.availableForTakeaway) {
      throw new HttpError(400, `"${dbItem.name}" is only available for Dine-In.`);
    }

    const allowedGroups = allowedGroupIdsByItem.get(dbItem.id) ?? new Set<string>();
    const chosenByGroup = new Map<string, ModifierSnapshot[]>();
    const uniqueOptionIds = [...new Set(entry.selectedOptionIds)];

    for (const optId of uniqueOptionIds) {
      const opt = optionMap.get(optId);
      if (!opt || !opt.isAvailable || !allowedGroups.has(opt.groupId)) {
        throw new HttpError(400, `Invalid modifier selection for "${dbItem.name}".`);
      }
      const grp = groupMap.get(opt.groupId);
      if (!grp) continue;

      const list = chosenByGroup.get(grp.id) ?? [];
      list.push({
        optionId: opt.id,
        groupName: grp.name,
        optionName: opt.name,
        priceDelta: opt.priceDelta,
      });
      chosenByGroup.set(grp.id, list);
    }

    // Validate min/max per attached modifier group
    for (const gid of allowedGroups) {
      const grp = groupMap.get(gid);
      if (!grp) continue;
      const count = chosenByGroup.get(gid)?.length ?? 0;
      const minRequired = grp.isRequired ? Math.max(1, grp.minSelections) : grp.minSelections;
      if (count < minRequired) {
        throw new HttpError(400, `Please select "${grp.name}" for "${dbItem.name}".`);
      }
      if (grp.maxSelections > 0 && count > grp.maxSelections) {
        throw new HttpError(
          400,
          `Too many selections for "${grp.name}" on "${dbItem.name}" (max ${grp.maxSelections}).`
        );
      }
    }

    const modifiersSnapshot = [...chosenByGroup.values()].flat();
    const modifiersDelta = modifiersSnapshot.reduce((sum, m) => sum + m.priceDelta, 0);
    const unitPrice = dbItem.basePrice + modifiersDelta;
    const lineTotal = unitPrice * entry.quantity;
    subtotalAmount += lineTotal;

    resolved.push({
      menuItemId: dbItem.id,
      itemNameSnapshot: dbItem.name,
      unitBasePrice: dbItem.basePrice,
      quantity: entry.quantity,
      modifiersSnapshot,
      lineTotal,
      specialInstructions: entry.specialInstructions?.trim() || null,
      sortOrder: idx,
    });
  }

  return { resolved, subtotalAmount };
}

export async function createOrUpdateDraft(input: CreateDraftInput, existingCode?: string) {
  const settings = await getCafeSettingsRow();
  const { resolved, subtotalAmount } = await resolveAndValidateItems(input.orderType, input.items);
  const totals = calculateTotals(subtotalAmount, settings);
  const expiresAt = new Date(Date.now() + env.DRAFT_TTL_MINUTES * 60 * 1000);

  let draftRow: typeof draftOrders.$inferSelect;

  if (existingCode) {
    const normalized = normalizeDraftCode(existingCode);
    const [existing] = await db
      .select()
      .from(draftOrders)
      .where(eq(draftOrders.code, normalized))
      .limit(1);

    if (!existing) {
      throw new HttpError(404, "Draft order not found.");
    }
    if (existing.status !== "PENDING") {
      throw new HttpError(
        409,
        `This order (${existing.code}) has already been ${existing.status.toLowerCase()} and can no longer be edited.`
      );
    }

    draftRow = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(draftOrders)
        .set({
          orderType: input.orderType,
          customerName: input.customerName?.trim() || null,
          customerNotes: input.customerNotes?.trim() || null,
          subtotalAmount: totals.subtotalAmount,
          serviceChargeAmount: totals.serviceChargeAmount,
          taxAmount: totals.taxAmount,
          totalAmount: totals.totalAmount,
          expiresAt,
          updatedAt: new Date(),
        })
        .where(eq(draftOrders.id, existing.id))
        .returning();

      await tx.delete(draftOrderItems).where(eq(draftOrderItems.draftOrderId, existing.id));
      await tx.insert(draftOrderItems).values(
        resolved.map((item) => ({
          draftOrderId: existing.id,
          ...item,
        }))
      );

      return updated;
    });
  } else {
    // Generate unique short code
    let code = generateDraftCode();
    for (let attempt = 0; attempt < 5; attempt++) {
      const [collision] = await db
        .select({ id: draftOrders.id })
        .from(draftOrders)
        .where(eq(draftOrders.code, code))
        .limit(1);
      if (!collision) break;
      code = generateDraftCode();
    }

    draftRow = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(draftOrders)
        .values({
          code,
          orderType: input.orderType,
          customerName: input.customerName?.trim() || null,
          customerNotes: input.customerNotes?.trim() || null,
          status: "PENDING",
          subtotalAmount: totals.subtotalAmount,
          serviceChargeAmount: totals.serviceChargeAmount,
          taxAmount: totals.taxAmount,
          totalAmount: totals.totalAmount,
          expiresAt,
        })
        .returning();

      await tx.insert(draftOrderItems).values(
        resolved.map((item) => ({
          draftOrderId: created.id,
          ...item,
        }))
      );

      return created;
    });
  }

  const [qrSvg, qrDataUrl] = await Promise.all([
    generateQrSvg(draftRow.code),
    generateQrDataUrl(draftRow.code),
  ]);

  return {
    draft: formatDraftResponse(draftRow, resolved, settings),
    qrSvg,
    qrDataUrl,
  };
}

function formatDraftResponse(
  draft: typeof draftOrders.$inferSelect,
  items: Array<{
    menuItemId: string;
    itemNameSnapshot: string;
    unitBasePrice: number;
    quantity: number;
    modifiersSnapshot: ModifierSnapshot[];
    lineTotal: number;
    specialInstructions: string | null;
  }>,
  settings: Awaited<ReturnType<typeof getCafeSettingsRow>>
) {
  return {
    id: draft.id,
    code: draft.code,
    orderType: draft.orderType,
    customerName: draft.customerName,
    customerNotes: draft.customerNotes,
    status: draft.status,
    currencyCode: settings.currencyCode,
    taxRateBps: settings.taxRateBps,
    serviceChargeBps: settings.serviceChargeBps,
    subtotalAmount: draft.subtotalAmount,
    serviceChargeAmount: draft.serviceChargeAmount,
    taxAmount: draft.taxAmount,
    totalAmount: draft.totalAmount,
    expiresAt: draft.expiresAt.toISOString(),
    createdAt: draft.createdAt.toISOString(),
    items: items.map((item) => ({
      menuItemId: item.menuItemId,
      name: item.itemNameSnapshot,
      unitBasePrice: item.unitBasePrice,
      quantity: item.quantity,
      modifiers: item.modifiersSnapshot ?? [],
      lineTotal: item.lineTotal,
      specialInstructions: item.specialInstructions,
    })),
  };
}

export async function getDraftByCode(rawCode: string, includeQr = false) {
  const code = normalizeDraftCode(rawCode);
  const [draft] = await db.select().from(draftOrders).where(eq(draftOrders.code, code)).limit(1);

  if (!draft) {
    throw new HttpError(404, `Order QR "${code}" was not found.`);
  }

  let effectiveDraft = draft;
  if (draft.status === "PENDING" && draft.expiresAt.getTime() < Date.now()) {
    const [expired] = await db
      .update(draftOrders)
      .set({ status: "EXPIRED", updatedAt: new Date() })
      .where(eq(draftOrders.id, draft.id))
      .returning();
    effectiveDraft = expired;
  }

  const [items, settings] = await Promise.all([
    db
      .select()
      .from(draftOrderItems)
      .where(eq(draftOrderItems.draftOrderId, draft.id))
      .orderBy(asc(draftOrderItems.sortOrder)),
    getCafeSettingsRow(),
  ]);

  const formatted = formatDraftResponse(effectiveDraft, items, settings);

  if (!includeQr) {
    return { draft: formatted };
  }

  const [qrSvg, qrDataUrl] = await Promise.all([
    generateQrSvg(effectiveDraft.code),
    generateQrDataUrl(effectiveDraft.code),
  ]);

  return { draft: formatted, qrSvg, qrDataUrl };
}

async function getNextDailyQueueNumber(tx: Parameters<Parameters<typeof db.transaction>[0]>[0]): Promise<number> {
  const startOfDay = getStartOfLocalDay();
  const [row] = await tx
    .select({ maxQueue: max(orders.queueNumber) })
    .from(orders)
    .where(gte(orders.createdAt, startOfDay));
  return (row?.maxQueue ?? 0) + 1;
}

async function assertScanablePendingDraft(rawCode: string) {
  const code = normalizeDraftCode(rawCode);
  const [draft] = await db.select().from(draftOrders).where(eq(draftOrders.code, code)).limit(1);
  if (!draft) {
    throw new HttpError(404, `Order QR "${code}" not found.`);
  }
  if (draft.status === "CONVERTED") {
    throw new HttpError(409, `Order QR "${code}" has already been paid.`);
  }
  if (draft.status === "CANCELLED") {
    throw new HttpError(409, `Order QR "${code}" was cancelled.`);
  }
  if (draft.status === "EXPIRED" || draft.expiresAt.getTime() < Date.now()) {
    if (draft.status !== "EXPIRED") {
      await db
        .update(draftOrders)
        .set({ status: "EXPIRED", updatedAt: new Date() })
        .where(eq(draftOrders.id, draft.id));
    }
    throw new HttpError(410, `Order QR "${code}" has expired. Please ask guest to re-submit.`);
  }

  const items = await db
    .select()
    .from(draftOrderItems)
    .where(eq(draftOrderItems.draftOrderId, draft.id))
    .orderBy(asc(draftOrderItems.sortOrder));

  return { draft, items };
}

export async function payDraftWithCash(rawCode: string, cashReceivedAmount: number) {
  const { draft, items } = await assertScanablePendingDraft(rawCode);
  const roundedCash = Math.round(cashReceivedAmount);

  if (roundedCash < draft.totalAmount) {
    throw new HttpError(400, "Cash received is less than the order total.");
  }

  const changeAmount = roundedCash - draft.totalAmount;
  const orderNumber = generateOrderNumber();
  const now = new Date();

  const createdOrder = await db.transaction(async (tx) => {
    const queueNumber = await getNextDailyQueueNumber(tx);
    const [order] = await tx
      .insert(orders)
      .values({
        orderNumber,
        queueNumber,
        draftCode: draft.code,
        orderType: draft.orderType,
        customerName: draft.customerName,
        customerNotes: draft.customerNotes,
        paymentMethod: "CASH",
        paymentStatus: "PAID",
        subtotalAmount: draft.subtotalAmount,
        taxAmount: draft.taxAmount,
        serviceChargeAmount: draft.serviceChargeAmount,
        totalAmount: draft.totalAmount,
        cashReceivedAmount: roundedCash,
        changeAmount,
        paidAt: now,
      })
      .returning();

    await tx.insert(orderItems).values(
      items.map((item) => ({
        orderId: order.id,
        menuItemId: item.menuItemId,
        itemNameSnapshot: item.itemNameSnapshot,
        unitBasePrice: item.unitBasePrice,
        quantity: item.quantity,
        modifiersSnapshot: item.modifiersSnapshot,
        lineTotal: item.lineTotal,
        specialInstructions: item.specialInstructions,
        sortOrder: item.sortOrder,
      }))
    );

    await tx.insert(payments).values({
      orderId: order.id,
      method: "CASH",
      status: "PAID",
      amount: draft.totalAmount,
      paidAt: now,
    });

    await tx
      .update(draftOrders)
      .set({ status: "CONVERTED", convertedOrderId: order.id, updatedAt: now })
      .where(eq(draftOrders.id, draft.id));

    return order;
  });

  const settings = await getCafeSettingsRow();
  const outputs = buildDualOrderOutputs({
    settings,
    order: createdOrder,
    items,
  });

  const printerStatus = await dispatchOptionalEscPosPrint(outputs, "BOTH");

  return {
    order: formatOrderSummary(createdOrder, settings.currencyCode),
    outputs,
    printerStatus,
  };
}

export async function initiateDraftQrisPayment(rawCode: string) {
  const { draft, items } = await assertScanablePendingDraft(rawCode);
  const orderNumber = generateOrderNumber();

  const qris = await createMidtransQrisCharge({
    orderNumber,
    grossAmount: draft.totalAmount,
  });

  const createdOrder = await db.transaction(async (tx) => {
    const queueNumber = await getNextDailyQueueNumber(tx);
    const [order] = await tx
      .insert(orders)
      .values({
        orderNumber,
        queueNumber,
        draftCode: draft.code,
        orderType: draft.orderType,
        customerName: draft.customerName,
        customerNotes: draft.customerNotes,
        paymentMethod: "QRIS",
        paymentStatus: "PENDING",
        subtotalAmount: draft.subtotalAmount,
        taxAmount: draft.taxAmount,
        serviceChargeAmount: draft.serviceChargeAmount,
        totalAmount: draft.totalAmount,
      })
      .returning();

    await tx.insert(orderItems).values(
      items.map((item) => ({
        orderId: order.id,
        menuItemId: item.menuItemId,
        itemNameSnapshot: item.itemNameSnapshot,
        unitBasePrice: item.unitBasePrice,
        quantity: item.quantity,
        modifiersSnapshot: item.modifiersSnapshot,
        lineTotal: item.lineTotal,
        specialInstructions: item.specialInstructions,
        sortOrder: item.sortOrder,
      }))
    );

    await tx.insert(payments).values({
      orderId: order.id,
      method: "QRIS",
      status: "PENDING",
      amount: draft.totalAmount,
      midtransOrderId: qris.midtransOrderId,
      midtransTransactionId: qris.transactionId,
      qrisString: qris.qrString,
      qrisUrl: qris.qrUrl,
      expiryTime: qris.expiryTime,
    });

    return order;
  });

  const settings = await getCafeSettingsRow();
  return {
    order: formatOrderSummary(createdOrder, settings.currencyCode),
    qris,
    midtransConfigured: isMidtransConfigured(),
  };
}

export async function markOrderPaid(orderNumber: string, midtransTransactionId?: string): Promise<{
  order: ReturnType<typeof formatOrderSummary>;
  outputs: DualOrderOutputs;
  printerStatus: Awaited<ReturnType<typeof dispatchOptionalEscPosPrint>>;
}> {
  const [existing] = await db
    .select()
    .from(orders)
    .where(eq(orders.orderNumber, orderNumber))
    .limit(1);

  if (!existing) {
    throw new HttpError(404, `Order "${orderNumber}" not found.`);
  }

  let finalOrder = existing;
  let newlyPaid = false;

  if (existing.paymentStatus !== "PAID") {
    const now = new Date();
    finalOrder = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(orders)
        .set({
          paymentStatus: "PAID",
          paidAt: now,
        })
        .where(eq(orders.id, existing.id))
        .returning();

      await tx
        .update(payments)
        .set({
          status: "PAID",
          paidAt: now,
          ...(midtransTransactionId ? { midtransTransactionId } : {}),
        })
        .where(eq(payments.orderId, existing.id));

      await tx
        .update(draftOrders)
        .set({
          status: "CONVERTED",
          convertedOrderId: existing.id,
          updatedAt: now,
        })
        .where(eq(draftOrders.code, existing.draftCode));

      return updated;
    });
    newlyPaid = true;
  }

  const [items, settings] = await Promise.all([
    db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, finalOrder.id))
      .orderBy(asc(orderItems.sortOrder)),
    getCafeSettingsRow(),
  ]);

  const outputs = buildDualOrderOutputs({
    settings,
    order: finalOrder,
    items,
  });

  const printerStatus = newlyPaid
    ? await dispatchOptionalEscPosPrint(outputs, "BOTH")
    : { cashierPrinter: "not_configured" as const, kitchenPrinter: "not_configured" as const };

  return {
    order: formatOrderSummary(finalOrder, settings.currencyCode),
    outputs,
    printerStatus,
  };
}

export async function pollOrderPaymentStatus(orderNumber: string) {
  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.orderNumber, orderNumber))
    .limit(1);

  if (!order) {
    throw new HttpError(404, `Order "${orderNumber}" not found.`);
  }

  if (order.paymentStatus === "PAID") {
    return markOrderPaid(order.orderNumber);
  }

  // Check Midtrans API directly if configured
  const [payment] = await db
    .select()
    .from(payments)
    .where(eq(payments.orderId, order.id))
    .orderBy(desc(payments.createdAt))
    .limit(1);

  if (payment?.midtransOrderId && isMidtransConfigured()) {
    const status = await fetchMidtransTransactionStatus(payment.midtransOrderId);
    if (status) {
      if (
        status.transactionStatus === "settlement" ||
        (status.transactionStatus === "capture" && status.fraudStatus !== "deny")
      ) {
        return markOrderPaid(order.orderNumber, status.transactionId);
      }
      if (["expire", "cancel", "deny"].includes(status.transactionStatus)) {
        const nextStatus = status.transactionStatus === "expire" ? "EXPIRED" : "FAILED";
        await db.transaction(async (tx) => {
          await tx
            .update(orders)
            .set({ paymentStatus: nextStatus })
            .where(eq(orders.id, order.id));
          await tx
            .update(payments)
            .set({ status: nextStatus })
            .where(eq(payments.id, payment.id));
        });
        const settings = await getCafeSettingsRow();
        return {
          order: formatOrderSummary({ ...order, paymentStatus: nextStatus }, settings.currencyCode),
          outputs: null,
          printerStatus: null,
        };
      }
    }
  }

  const settings = await getCafeSettingsRow();
  return {
    order: formatOrderSummary(order, settings.currencyCode),
    outputs: null,
    printerStatus: null,
  };
}

export async function handleMidtransWebhookNotification(payload: {
  order_id: string;
  status_code: string;
  gross_amount: string;
  transaction_status: string;
  fraud_status?: string;
  transaction_id?: string;
}) {
  const [payment] = await db
    .select()
    .from(payments)
    .where(eq(payments.midtransOrderId, payload.order_id))
    .limit(1);

  if (!payment) return { handled: false, reason: "payment_not_found" };

  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, payment.orderId))
    .limit(1);

  if (!order) return { handled: false, reason: "order_not_found" };

  if (
    payload.transaction_status === "settlement" ||
    (payload.transaction_status === "capture" && payload.fraud_status !== "deny")
  ) {
    await markOrderPaid(order.orderNumber, payload.transaction_id);
    return { handled: true, status: "PAID" };
  }

  if (["expire", "cancel", "deny"].includes(payload.transaction_status)) {
    const nextStatus = payload.transaction_status === "expire" ? "EXPIRED" : "FAILED";
    await db.transaction(async (tx) => {
      await tx.update(orders).set({ paymentStatus: nextStatus }).where(eq(orders.id, order.id));
      await tx.update(payments).set({ status: nextStatus }).where(eq(payments.id, payment.id));
    });
    return { handled: true, status: nextStatus };
  }

  return { handled: true, status: payload.transaction_status };
}

export async function getOrderDualOutputs(orderNumber: string) {
  const [order] = await db
    .select()
    .from(orders)
    .where(eq(orders.orderNumber, orderNumber))
    .limit(1);

  if (!order) {
    throw new HttpError(404, `Order "${orderNumber}" not found.`);
  }
  if (order.paymentStatus !== "PAID") {
    throw new HttpError(400, "Dual outputs are only generated for PAID orders.");
  }

  const [items, settings] = await Promise.all([
    db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id))
      .orderBy(asc(orderItems.sortOrder)),
    getCafeSettingsRow(),
  ]);

  return {
    order: formatOrderSummary(order, settings.currencyCode),
    outputs: buildDualOrderOutputs({ settings, order, items }),
  };
}

export async function getTodayPaidOrders() {
  const startOfDay = getStartOfLocalDay();
  const [settings, rows] = await Promise.all([
    getCafeSettingsRow(),
    db
      .select()
      .from(orders)
      .where(and(eq(orders.paymentStatus, "PAID"), gte(orders.createdAt, startOfDay)))
      .orderBy(desc(orders.paidAt), desc(orders.createdAt)),
  ]);

  if (rows.length === 0) {
    return {
      currencyCode: settings.currencyCode,
      totalRevenue: 0,
      orderCount: 0,
      orders: [],
    };
  }

  const orderIds = rows.map((r) => r.id);
  const allItems = await db
    .select()
    .from(orderItems)
    .where(inArray(orderItems.orderId, orderIds))
    .orderBy(asc(orderItems.sortOrder));

  const itemsByOrder = new Map<string, typeof allItems>();
  for (const item of allItems) {
    const list = itemsByOrder.get(item.orderId) ?? [];
    list.push(item);
    itemsByOrder.set(item.orderId, list);
  }

  const totalRevenue = rows.reduce((sum, o) => sum + o.totalAmount, 0);

  return {
    currencyCode: settings.currencyCode,
    totalRevenue,
    orderCount: rows.length,
    orders: rows.map((o) => {
      const items = itemsByOrder.get(o.id) ?? [];
      return {
        ...formatOrderSummary(o, settings.currencyCode),
        itemCount: items.reduce((sum, i) => sum + i.quantity, 0),
        outputs: buildDualOrderOutputs({ settings, order: o, items }),
      };
    }),
  };
}

function formatOrderSummary(order: typeof orders.$inferSelect, currencyCode: string) {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    queueNumber: order.queueNumber,
    queueLabel: formatQueueNumber(order.queueNumber),
    draftCode: order.draftCode,
    orderType: order.orderType,
    customerName: order.customerName,
    customerNotes: order.customerNotes,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    currencyCode,
    subtotalAmount: order.subtotalAmount,
    serviceChargeAmount: order.serviceChargeAmount,
    taxAmount: order.taxAmount,
    totalAmount: order.totalAmount,
    cashReceivedAmount: order.cashReceivedAmount,
    changeAmount: order.changeAmount,
    paidAt: order.paidAt ? order.paidAt.toISOString() : null,
    createdAt: order.createdAt.toISOString(),
  };
}
