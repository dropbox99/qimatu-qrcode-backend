import net from "net";
import type { ModifierSnapshot } from "../db/schema";
import { env } from "../config/env";
import type { OrderType, PaymentMethod, PrintJobType } from "../utils/constants";
import { formatBpsPercent, formatMoney, formatQueueNumber } from "../utils/common";
import type { CafeSettingsRow } from "./pricing.service";

export interface PrintLineItem {
  name: string;
  quantity: number;
  unitBasePrice: number;
  lineTotal: number;
  modifiers: ModifierSnapshot[];
  specialInstructions: string | null;
}

export interface CustomerBillOutput {
  outputType: "CUSTOMER_BILL";
  cafeName: string;
  address: string | null;
  phone: string | null;
  currencyCode: string;
  orderNumber: string;
  queueNumber: number;
  queueLabel: string;
  draftCode: string;
  orderType: OrderType;
  customerName: string | null;
  customerNotes: string | null;
  paidAt: string;
  paymentMethod: PaymentMethod;
  subtotalAmount: number;
  serviceChargeBps: number;
  serviceChargeAmount: number;
  taxRateBps: number;
  taxAmount: number;
  totalAmount: number;
  cashReceivedAmount: number | null;
  changeAmount: number | null;
  items: PrintLineItem[];
  footerText: string | null;
}

export interface KitchenNoteOutput {
  outputType: "KITCHEN_NOTE";
  cafeName: string;
  orderNumber: string;
  queueNumber: number;
  queueLabel: string;
  orderType: OrderType;
  customerName: string | null;
  customerNotes: string | null;
  paidAt: string;
  totalItemCount: number;
  items: Array<{
    name: string;
    quantity: number;
    modifiers: string[];
    specialInstructions: string | null;
  }>;
}

export interface DualOrderOutputs {
  bill: CustomerBillOutput;
  kitchenNote: KitchenNoteOutput;
}

export function buildDualOrderOutputs(params: {
  settings: CafeSettingsRow;
  order: {
    orderNumber: string;
    queueNumber: number;
    draftCode: string;
    orderType: OrderType;
    customerName: string | null;
    customerNotes: string | null;
    paymentMethod: PaymentMethod;
    subtotalAmount: number;
    taxAmount: number;
    serviceChargeAmount: number;
    totalAmount: number;
    cashReceivedAmount: number | null;
    changeAmount: number | null;
    paidAt: Date | null;
    createdAt: Date;
  };
  items: Array<{
    itemNameSnapshot: string;
    unitBasePrice: number;
    quantity: number;
    modifiersSnapshot: ModifierSnapshot[];
    lineTotal: number;
    specialInstructions: string | null;
  }>;
}): DualOrderOutputs {
  const { settings, order, items } = params;
  const paidIso = (order.paidAt ?? order.createdAt).toISOString();
  const queueLabel = formatQueueNumber(order.queueNumber);

  const bill: CustomerBillOutput = {
    outputType: "CUSTOMER_BILL",
    cafeName: settings.cafeName,
    address: settings.address,
    phone: settings.phone,
    currencyCode: settings.currencyCode,
    orderNumber: order.orderNumber,
    queueNumber: order.queueNumber,
    queueLabel,
    draftCode: order.draftCode,
    orderType: order.orderType,
    customerName: order.customerName,
    customerNotes: order.customerNotes,
    paidAt: paidIso,
    paymentMethod: order.paymentMethod,
    subtotalAmount: order.subtotalAmount,
    serviceChargeBps: settings.serviceChargeBps,
    serviceChargeAmount: order.serviceChargeAmount,
    taxRateBps: settings.taxRateBps,
    taxAmount: order.taxAmount,
    totalAmount: order.totalAmount,
    cashReceivedAmount: order.cashReceivedAmount,
    changeAmount: order.changeAmount,
    items: items.map((item) => ({
      name: item.itemNameSnapshot,
      quantity: item.quantity,
      unitBasePrice: item.unitBasePrice,
      lineTotal: item.lineTotal,
      modifiers: item.modifiersSnapshot ?? [],
      specialInstructions: item.specialInstructions,
    })),
    footerText: settings.receiptFooterText,
  };

  const totalItemCount = items.reduce((sum, item) => sum + item.quantity, 0);

  const kitchenNote: KitchenNoteOutput = {
    outputType: "KITCHEN_NOTE",
    cafeName: settings.cafeName,
    orderNumber: order.orderNumber,
    queueNumber: order.queueNumber,
    queueLabel,
    orderType: order.orderType,
    customerName: order.customerName,
    customerNotes: order.customerNotes,
    paidAt: paidIso,
    totalItemCount,
    items: items.map((item) => ({
      name: item.itemNameSnapshot,
      quantity: item.quantity,
      modifiers: (item.modifiersSnapshot ?? []).map((m) => m.optionName),
      specialInstructions: item.specialInstructions,
    })),
  };

  return { bill, kitchenNote };
}

// ============================================================================
// Optional Raw ESC/POS Network Thermal Printer Dispatch
// ============================================================================

const ESC = 0x1b;
const GS = 0x1d;
const CMD_INIT = Buffer.from([ESC, 0x40]);
const CMD_ALIGN_LEFT = Buffer.from([ESC, 0x61, 0x00]);
const CMD_ALIGN_CENTER = Buffer.from([ESC, 0x61, 0x01]);
const CMD_BOLD_ON = Buffer.from([ESC, 0x45, 0x01]);
const CMD_BOLD_OFF = Buffer.from([ESC, 0x45, 0x00]);
const CMD_DOUBLE_HEIGHT_ON = Buffer.from([ESC, 0x21, 0x10]);
const CMD_NORMAL_SIZE = Buffer.from([ESC, 0x21, 0x00]);
const CMD_FEED_AND_CUT = Buffer.from([ESC, 0x64, 0x04, GS, 0x56, 0x41, 0x03]);

function padTwoColumns(left: string, right: string, width: number): string {
  const maxLeft = Math.max(1, width - right.length - 1);
  const clippedLeft = left.length > maxLeft ? left.slice(0, maxLeft) : left;
  const spaces = Math.max(1, width - clippedLeft.length - right.length);
  return `${clippedLeft}${" ".repeat(spaces)}${right}`;
}

export function buildBillEscPos(bill: CustomerBillOutput, width = env.PRINTER_PAPER_WIDTH): Buffer {
  const chunks: Buffer[] = [];
  const divider = "-".repeat(width);
  const line = (text: string) => chunks.push(Buffer.from(`${text}\n`, "utf8"));

  chunks.push(CMD_INIT, CMD_ALIGN_CENTER, CMD_BOLD_ON, CMD_DOUBLE_HEIGHT_ON);
  line(bill.cafeName);
  chunks.push(CMD_NORMAL_SIZE, CMD_BOLD_OFF);
  if (bill.address) line(bill.address);
  if (bill.phone) line(bill.phone);
  line(divider);

  chunks.push(CMD_BOLD_ON);
  line(`*** STRUK PEMBAYARAN / PAID ***`);
  line(`ANTREAN ${bill.queueLabel}`);
  chunks.push(CMD_BOLD_OFF, CMD_ALIGN_LEFT);

  line(padTwoColumns("Order:", bill.orderNumber, width));
  line(padTwoColumns("Type:", bill.orderType === "DINE_IN" ? "DINE-IN" : "TAKE-AWAY", width));
  if (bill.customerName) line(padTwoColumns("Guest:", bill.customerName, width));
  line(
    padTwoColumns(
      "Time:",
      new Date(bill.paidAt).toLocaleString("id-ID", {
        hour12: false,
        dateStyle: "short",
        timeStyle: "short",
      }),
      width
    )
  );
  line(divider);

  for (const item of bill.items) {
    line(
      padTwoColumns(`${item.quantity}x ${item.name}`, formatMoney(item.lineTotal, bill.currencyCode), width)
    );
    for (const mod of item.modifiers) {
      const modText = `  + ${mod.optionName}`;
      if (mod.priceDelta > 0) {
        line(
          padTwoColumns(modText, `+${formatMoney(mod.priceDelta * item.quantity, bill.currencyCode)}`, width)
        );
      } else {
        line(modText);
      }
    }
    if (item.specialInstructions) {
      line(`  Note: ${item.specialInstructions}`);
    }
  }

  line(divider);
  line(padTwoColumns("Subtotal", formatMoney(bill.subtotalAmount, bill.currencyCode), width));
  if (bill.serviceChargeAmount > 0) {
    line(
      padTwoColumns(
        `Service (${formatBpsPercent(bill.serviceChargeBps)})`,
        formatMoney(bill.serviceChargeAmount, bill.currencyCode),
        width
      )
    );
  }
  if (bill.taxAmount > 0) {
    line(
      padTwoColumns(
        `Tax (${formatBpsPercent(bill.taxRateBps)})`,
        formatMoney(bill.taxAmount, bill.currencyCode),
        width
      )
    );
  }
  chunks.push(CMD_BOLD_ON);
  line(padTwoColumns("TOTAL", formatMoney(bill.totalAmount, bill.currencyCode), width));
  chunks.push(CMD_BOLD_OFF);
  line(padTwoColumns("Payment", bill.paymentMethod, width));
  if (bill.paymentMethod === "CASH" && bill.cashReceivedAmount != null) {
    line(padTwoColumns("Cash", formatMoney(bill.cashReceivedAmount, bill.currencyCode), width));
    line(padTwoColumns("Change", formatMoney(bill.changeAmount ?? 0, bill.currencyCode), width));
  }

  line(divider);
  if (bill.footerText) {
    chunks.push(CMD_ALIGN_CENTER);
    line(bill.footerText);
  }
  chunks.push(CMD_FEED_AND_CUT);
  return Buffer.concat(chunks);
}

export function buildKitchenNoteEscPos(
  note: KitchenNoteOutput,
  width = env.PRINTER_PAPER_WIDTH
): Buffer {
  const chunks: Buffer[] = [];
  const divider = "=".repeat(width);
  const line = (text: string) => chunks.push(Buffer.from(`${text}\n`, "utf8"));

  chunks.push(CMD_INIT, CMD_ALIGN_CENTER, CMD_BOLD_ON, CMD_DOUBLE_HEIGHT_ON);
  line(`KITCHEN NOTE ${note.queueLabel}`);
  chunks.push(CMD_NORMAL_SIZE);
  line(note.orderType === "DINE_IN" ? "[ DINE-IN ]" : "[ TAKE-AWAY ]");
  chunks.push(CMD_BOLD_OFF, CMD_ALIGN_LEFT);
  line(divider);

  line(padTwoColumns("Order:", note.orderNumber, width));
  if (note.customerName) line(padTwoColumns("Guest:", note.customerName, width));
  line(
    padTwoColumns(
      "Time:",
      new Date(note.paidAt).toLocaleString("id-ID", {
        hour12: false,
        dateStyle: "short",
        timeStyle: "short",
      }),
      width
    )
  );
  line(divider);

  for (const item of note.items) {
    chunks.push(CMD_BOLD_ON, CMD_DOUBLE_HEIGHT_ON);
    line(`${item.quantity}x ${item.name}`);
    chunks.push(CMD_NORMAL_SIZE, CMD_BOLD_OFF);
    for (const mod of item.modifiers) {
      line(`   + ${mod}`);
    }
    if (item.specialInstructions) {
      line(`   * ${item.specialInstructions}`);
    }
  }

  if (note.customerNotes) {
    line(divider);
    chunks.push(CMD_BOLD_ON);
    line(`NOTE: ${note.customerNotes}`);
    chunks.push(CMD_BOLD_OFF);
  }

  line(divider);
  line(padTwoColumns("Total Items:", String(note.totalItemCount), width));
  chunks.push(CMD_FEED_AND_CUT);
  return Buffer.concat(chunks);
}

function sendTcpBuffer(host: string, port: number, data: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    socket.setTimeout(4000);
    socket.connect(port, host, () => {
      socket.write(data, () => {
        socket.end();
        resolve();
      });
    });
    socket.on("timeout", () => {
      socket.destroy();
      reject(new Error(`Printer timeout (${host}:${port})`));
    });
    socket.on("error", (err) => {
      socket.destroy();
      reject(err);
    });
  });
}

export async function dispatchOptionalEscPosPrint(
  outputs: DualOrderOutputs,
  target: PrintJobType | "BOTH" = "BOTH"
): Promise<{
  cashierPrinter: "sent" | "not_configured" | "failed";
  kitchenPrinter: "sent" | "not_configured" | "failed";
}> {
  const result: {
    cashierPrinter: "sent" | "not_configured" | "failed";
    kitchenPrinter: "sent" | "not_configured" | "failed";
  } = {
    cashierPrinter: "not_configured",
    kitchenPrinter: "not_configured",
  };

  if ((target === "BOTH" || target === "CUSTOMER_BILL") && env.CASHIER_PRINTER_HOST) {
    try {
      await sendTcpBuffer(
        env.CASHIER_PRINTER_HOST,
        env.CASHIER_PRINTER_PORT,
        buildBillEscPos(outputs.bill)
      );
      result.cashierPrinter = "sent";
    } catch (err) {
      console.error("[Printer] Cashier ESC/POS error:", err);
      result.cashierPrinter = "failed";
    }
  }

  if ((target === "BOTH" || target === "KITCHEN_NOTE") && env.KITCHEN_PRINTER_HOST) {
    try {
      await sendTcpBuffer(
        env.KITCHEN_PRINTER_HOST,
        env.KITCHEN_PRINTER_PORT,
        buildKitchenNoteEscPos(outputs.kitchenNote)
      );
      result.kitchenPrinter = "sent";
    } catch (err) {
      console.error("[Printer] Kitchen ESC/POS error:", err);
      result.kitchenPrinter = "failed";
    }
  }

  return result;
}
