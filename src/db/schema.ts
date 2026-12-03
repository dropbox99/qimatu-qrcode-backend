import {
  pgTable,
  pgEnum,
  uuid,
  varchar,
  text,
  integer,
  boolean,
  timestamp,
  char,
  jsonb,
  primaryKey,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import {
  DRAFT_STATUSES,
  MODIFIER_SELECTION_TYPES,
  ORDER_TYPES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
} from "../utils/constants";

// ============================================================================
// 1. PostgreSQL Enums
// ============================================================================

export const orderTypeEnum = pgEnum("order_type", ORDER_TYPES);
export const modifierSelectionTypeEnum = pgEnum(
  "modifier_selection_type",
  MODIFIER_SELECTION_TYPES
);
export const draftStatusEnum = pgEnum("draft_status", DRAFT_STATUSES);
export const paymentMethodEnum = pgEnum("payment_method", PAYMENT_METHODS);
export const paymentStatusEnum = pgEnum("payment_status", PAYMENT_STATUSES);

// ============================================================================
// 2. JSON Snapshot Types
// ============================================================================

export interface ModifierSnapshot {
  optionId: string;
  groupName: string;
  optionName: string;
  priceDelta: number;
}

// ============================================================================
// 3. Cafe Settings & Cashier Sessions (Single-Cashier Auth, No Roles)
// ============================================================================

export const cafeSettings = pgTable("cafe_settings", {
  id: integer("id").primaryKey().default(1),
  cafeName: varchar("cafe_name", { length: 120 }).notNull().default("Qimatu Coffee & Eatery"),
  address: text("address"),
  phone: varchar("phone", { length: 40 }),
  currencyCode: char("currency_code", { length: 3 }).notNull().default("IDR"),
  taxRateBps: integer("tax_rate_bps").notNull().default(1000), // 10%
  serviceChargeBps: integer("service_charge_bps").notNull().default(500), // 5%
  receiptFooterText: text("receipt_footer_text"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cashierSessions = pgTable(
  "cashier_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tokenHash: char("token_hash", { length: 64 }).notNull().unique(),
    username: varchar("username", { length: 80 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_cashier_sessions_token_hash").on(table.tokenHash)]
);

// ============================================================================
// 4. Menu Categories, Items & Modifiers (Same Data Model as Qimatu)
// ============================================================================

export const menuCategories = pgTable("menu_categories", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 80 }).notNull(),
  slug: varchar("slug", { length: 80 }).notNull().unique(),
  description: text("description"),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const menuItems = pgTable(
  "menu_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => menuCategories.id, { onDelete: "restrict" }),
    sku: varchar("sku", { length: 40 }).unique(),
    name: varchar("name", { length: 120 }).notNull(),
    description: text("description"),
    imageUrl: text("image_url"),
    basePrice: integer("base_price").notNull(),
    prepTimeMinutes: integer("prep_time_minutes").notNull().default(5),
    isAvailable: boolean("is_available").notNull().default(true),
    availableForDineIn: boolean("available_for_dine_in").notNull().default(true),
    availableForTakeaway: boolean("available_for_takeaway").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_menu_items_category").on(table.categoryId)]
);

export const modifierGroups = pgTable("modifier_groups", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 80 }).notNull(),
  selectionType: modifierSelectionTypeEnum("selection_type").notNull().default("SINGLE"),
  isRequired: boolean("is_required").notNull().default(false),
  minSelections: integer("min_selections").notNull().default(0),
  maxSelections: integer("max_selections").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const modifierOptions = pgTable(
  "modifier_options",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => modifierGroups.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 80 }).notNull(),
    priceDelta: integer("price_delta").notNull().default(0),
    isDefault: boolean("is_default").notNull().default(false),
    isAvailable: boolean("is_available").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [index("idx_modifier_options_group").on(table.groupId)]
);

export const menuItemModifierGroups = pgTable(
  "menu_item_modifier_groups",
  {
    menuItemId: uuid("menu_item_id")
      .notNull()
      .references(() => menuItems.id, { onDelete: "cascade" }),
    modifierGroupId: uuid("modifier_group_id")
      .notNull()
      .references(() => modifierGroups.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.menuItemId, table.modifierGroupId] })]
);

// ============================================================================
// 5. Draft Orders (Guest QR Cart Before Cashier Scan & Payment)
// ============================================================================

export const draftOrders = pgTable(
  "draft_orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 20 }).notNull().unique(),
    orderType: orderTypeEnum("order_type").notNull().default("DINE_IN"),
    customerName: varchar("customer_name", { length: 80 }),
    customerNotes: text("customer_notes"),
    status: draftStatusEnum("status").notNull().default("PENDING"),
    subtotalAmount: integer("subtotal_amount").notNull(),
    taxAmount: integer("tax_amount").notNull(),
    serviceChargeAmount: integer("service_charge_amount").notNull(),
    totalAmount: integer("total_amount").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    convertedOrderId: uuid("converted_order_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_draft_orders_code").on(table.code),
    index("idx_draft_orders_status").on(table.status),
  ]
);

export const draftOrderItems = pgTable(
  "draft_order_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    draftOrderId: uuid("draft_order_id")
      .notNull()
      .references(() => draftOrders.id, { onDelete: "cascade" }),
    menuItemId: uuid("menu_item_id")
      .notNull()
      .references(() => menuItems.id, { onDelete: "restrict" }),
    itemNameSnapshot: varchar("item_name_snapshot", { length: 120 }).notNull(),
    unitBasePrice: integer("unit_base_price").notNull(),
    quantity: integer("quantity").notNull(),
    modifiersSnapshot: jsonb("modifiers_snapshot").$type<ModifierSnapshot[]>().notNull().default([]),
    lineTotal: integer("line_total").notNull(),
    specialInstructions: text("special_instructions"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [index("idx_draft_order_items_draft").on(table.draftOrderId)]
);

// ============================================================================
// 6. Finalized Orders & Payments (Created at Cashier)
// ============================================================================

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderNumber: varchar("order_number", { length: 32 }).notNull().unique(),
    queueNumber: integer("queue_number").notNull(),
    draftCode: varchar("draft_code", { length: 20 }).notNull(),
    orderType: orderTypeEnum("order_type").notNull().default("DINE_IN"),
    customerName: varchar("customer_name", { length: 80 }),
    customerNotes: text("customer_notes"),
    paymentMethod: paymentMethodEnum("payment_method").notNull(),
    paymentStatus: paymentStatusEnum("payment_status").notNull().default("PENDING"),
    subtotalAmount: integer("subtotal_amount").notNull(),
    taxAmount: integer("tax_amount").notNull(),
    serviceChargeAmount: integer("service_charge_amount").notNull(),
    totalAmount: integer("total_amount").notNull(),
    cashReceivedAmount: integer("cash_received_amount"),
    changeAmount: integer("change_amount"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("idx_orders_order_number").on(table.orderNumber),
    index("idx_orders_created_at").on(table.createdAt),
    index("idx_orders_payment_status").on(table.paymentStatus),
  ]
);

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    menuItemId: uuid("menu_item_id")
      .notNull()
      .references(() => menuItems.id, { onDelete: "restrict" }),
    itemNameSnapshot: varchar("item_name_snapshot", { length: 120 }).notNull(),
    unitBasePrice: integer("unit_base_price").notNull(),
    quantity: integer("quantity").notNull(),
    modifiersSnapshot: jsonb("modifiers_snapshot").$type<ModifierSnapshot[]>().notNull().default([]),
    lineTotal: integer("line_total").notNull(),
    specialInstructions: text("special_instructions"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [index("idx_order_items_order").on(table.orderId)]
);

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    method: paymentMethodEnum("method").notNull(),
    status: paymentStatusEnum("status").notNull().default("PENDING"),
    amount: integer("amount").notNull(),
    midtransOrderId: varchar("midtrans_order_id", { length: 80 }),
    midtransTransactionId: varchar("midtrans_transaction_id", { length: 120 }),
    qrisString: text("qris_string"),
    qrisUrl: text("qris_url"),
    expiryTime: varchar("expiry_time", { length: 64 }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_payments_order").on(table.orderId),
    index("idx_payments_midtrans_order").on(table.midtransOrderId),
  ]
);
