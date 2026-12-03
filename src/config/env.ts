import dotenv from "dotenv";

dotenv.config();

function optionalString(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

export const env = {
  PORT: Number(process.env.PORT || 4000),
  NODE_ENV: process.env.NODE_ENV || "development",
  IS_PRODUCTION: process.env.NODE_ENV === "production",
  DATABASE_URL:
    process.env.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/qimatu_qrcode",
  FRONTEND_URL: (process.env.FRONTEND_URL || "http://localhost:3000").replace(/\/+$/, ""),
  CASHIER_USERNAME: process.env.CASHIER_USERNAME || "cashier",
  CASHIER_PASSWORD: process.env.CASHIER_PASSWORD || "1234",
  DRAFT_TTL_MINUTES: Math.max(15, Number(process.env.DRAFT_TTL_MINUTES || 180)),
  MIDTRANS_SERVER_KEY: optionalString(process.env.MIDTRANS_SERVER_KEY),
  MIDTRANS_CLIENT_KEY: optionalString(process.env.MIDTRANS_CLIENT_KEY),
  MIDTRANS_IS_PRODUCTION: process.env.MIDTRANS_IS_PRODUCTION === "true",
  MIDTRANS_WEBHOOK_SECRET: optionalString(process.env.MIDTRANS_WEBHOOK_SECRET),
  CASHIER_PRINTER_HOST: optionalString(process.env.CASHIER_PRINTER_HOST),
  CASHIER_PRINTER_PORT: Number(process.env.CASHIER_PRINTER_PORT || 9100),
  KITCHEN_PRINTER_HOST: optionalString(process.env.KITCHEN_PRINTER_HOST),
  KITCHEN_PRINTER_PORT: Number(process.env.KITCHEN_PRINTER_PORT || 9100),
  PRINTER_PAPER_WIDTH: Number(process.env.PRINTER_PAPER_WIDTH || 32),
};
