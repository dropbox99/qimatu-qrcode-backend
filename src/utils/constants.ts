export const ORDER_TYPES = ["DINE_IN", "TAKEAWAY"] as const;
export type OrderType = (typeof ORDER_TYPES)[number];

export const MODIFIER_SELECTION_TYPES = ["SINGLE", "MULTIPLE"] as const;
export type ModifierSelectionType = (typeof MODIFIER_SELECTION_TYPES)[number];

export const DRAFT_STATUSES = ["PENDING", "CONVERTED", "CANCELLED", "EXPIRED"] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

export const PAYMENT_METHODS = ["CASH", "QRIS"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = ["PENDING", "PAID", "FAILED", "EXPIRED"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PRINT_JOB_TYPES = ["CUSTOMER_BILL", "KITCHEN_NOTE"] as const;
export type PrintJobType = (typeof PRINT_JOB_TYPES)[number];

export const CASHIER_SESSION_COOKIE = "qimatu_cashier_session";
