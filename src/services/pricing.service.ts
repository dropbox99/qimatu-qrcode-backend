import { eq } from "drizzle-orm";
import { db } from "../db";
import { cafeSettings } from "../db/schema";

export interface CafeSettingsRow {
  id: number;
  cafeName: string;
  address: string | null;
  phone: string | null;
  currencyCode: string;
  taxRateBps: number;
  serviceChargeBps: number;
  receiptFooterText: string | null;
}

export async function getCafeSettingsRow(): Promise<CafeSettingsRow> {
  const [row] = await db.select().from(cafeSettings).where(eq(cafeSettings.id, 1)).limit(1);
  if (row) return row;

  return {
    id: 1,
    cafeName: "Qimatu Coffee & Eatery",
    address: "Jl. Kemang Raya No. 88, Jakarta Selatan",
    phone: "+62 21 555 0199",
    currencyCode: "IDR",
    taxRateBps: 1000,
    serviceChargeBps: 500,
    receiptFooterText: "Terima kasih telah berkunjung ke Qimatu!",
  };
}

export function calculateTotals(
  subtotalAmount: number,
  settings: Pick<CafeSettingsRow, "taxRateBps" | "serviceChargeBps">
): {
  subtotalAmount: number;
  serviceChargeAmount: number;
  taxAmount: number;
  totalAmount: number;
} {
  const serviceChargeAmount = Math.round((subtotalAmount * settings.serviceChargeBps) / 10000);
  const taxAmount = Math.round(((subtotalAmount + serviceChargeAmount) * settings.taxRateBps) / 10000);
  const totalAmount = subtotalAmount + serviceChargeAmount + taxAmount;
  return { subtotalAmount, serviceChargeAmount, taxAmount, totalAmount };
}
