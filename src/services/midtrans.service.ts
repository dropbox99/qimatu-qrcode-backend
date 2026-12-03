import crypto from "crypto";
import { env } from "../config/env";
import { generateQrSvg } from "./qr.service";

const SANDBOX_API_BASE = "https://api.sandbox.midtrans.com";
const PROD_API_BASE = "https://api.midtrans.com";

export function isMidtransConfigured(): boolean {
  return Boolean(env.MIDTRANS_SERVER_KEY && env.MIDTRANS_SERVER_KEY.length > 0);
}

function getAuthHeader(): string {
  const key = env.MIDTRANS_SERVER_KEY ?? "";
  return `Basic ${Buffer.from(`${key}:`).toString("base64")}`;
}

export function buildMidtransOrderId(orderNumber: string): string {
  const suffix = Date.now().toString(36).slice(-5).toUpperCase();
  return `${orderNumber}-${suffix}`;
}

export interface MidtransQrisResult {
  midtransOrderId: string;
  transactionId: string | null;
  qrString: string | null;
  qrUrl: string | null;
  qrSvg: string | null;
  amount: number;
  expiryTime: string | null;
  isSimulated: boolean;
}

export async function createMidtransQrisCharge(params: {
  orderNumber: string;
  grossAmount: number;
}): Promise<MidtransQrisResult> {
  const midtransOrderId = buildMidtransOrderId(params.orderNumber);
  const amount = Math.round(params.grossAmount);

  // If Midtrans keys are not set yet (local/staging demo), generate a simulated QRIS payload
  // so the cashier can still test the full QRIS -> Dual Output workflow cleanly.
  if (!isMidtransConfigured()) {
    const simulatedPayload = `00020101021226QIMATU-DEMO-QRIS-${midtransOrderId}-AMT-${amount}`;
    const qrSvg = await generateQrSvg(simulatedPayload);
    const expiryTime = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    return {
      midtransOrderId,
      transactionId: `SIM-${midtransOrderId}`,
      qrString: simulatedPayload,
      qrUrl: null,
      qrSvg,
      amount,
      expiryTime,
      isSimulated: true,
    };
  }

  const baseUrl = env.MIDTRANS_IS_PRODUCTION ? PROD_API_BASE : SANDBOX_API_BASE;
  const res = await fetch(`${baseUrl}/v2/charge`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: getAuthHeader(),
    },
    body: JSON.stringify({
      payment_type: "qris",
      transaction_details: {
        order_id: midtransOrderId,
        gross_amount: amount,
      },
      qris: {
        acquirer: "gopay",
      },
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    status_code?: string;
    status_message?: string;
    transaction_id?: string;
    qr_string?: string;
    expiry_time?: string;
    actions?: Array<{ name: string; url: string }>;
  };

  if (!res.ok || (data.status_code && !["200", "201"].includes(data.status_code))) {
    throw new Error(data.status_message || `Midtrans QRIS charge failed (${res.status}).`);
  }

  const qrString = data.qr_string ?? null;
  const qrUrl = data.actions?.find((a) => a.name === "generate-qr-code")?.url ?? null;
  const qrSvg = qrString ? await generateQrSvg(qrString) : null;

  return {
    midtransOrderId,
    transactionId: data.transaction_id ?? null,
    qrString,
    qrUrl,
    qrSvg,
    amount,
    expiryTime: data.expiry_time ?? null,
    isSimulated: false,
  };
}

export async function fetchMidtransTransactionStatus(midtransOrderId: string): Promise<{
  transactionStatus: string;
  fraudStatus?: string;
  transactionId?: string;
} | null> {
  if (!isMidtransConfigured()) return null;

  const baseUrl = env.MIDTRANS_IS_PRODUCTION ? PROD_API_BASE : SANDBOX_API_BASE;
  const res = await fetch(`${baseUrl}/v2/${encodeURIComponent(midtransOrderId)}/status`, {
    headers: {
      Accept: "application/json",
      Authorization: getAuthHeader(),
    },
  });

  if (!res.ok) return null;

  const data = (await res.json().catch(() => ({}))) as {
    transaction_status?: string;
    fraud_status?: string;
    transaction_id?: string;
  };

  if (!data.transaction_status) return null;

  return {
    transactionStatus: data.transaction_status,
    fraudStatus: data.fraud_status,
    transactionId: data.transaction_id,
  };
}

export function verifyMidtransWebhookSignature(params: {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  signatureKey: string;
}): boolean {
  const secrets = [env.MIDTRANS_WEBHOOK_SECRET, env.MIDTRANS_SERVER_KEY].filter(
    (s): s is string => Boolean(s && s.length > 0)
  );
  if (secrets.length === 0) return false;

  const provided = Buffer.from(params.signatureKey);
  for (const secret of secrets) {
    const expected = crypto
      .createHash("sha512")
      .update(`${params.orderId}${params.statusCode}${params.grossAmount}${secret}`)
      .digest("hex");
    const expectedBuf = Buffer.from(expected);
    if (
      provided.length === expectedBuf.length &&
      crypto.timingSafeEqual(provided, expectedBuf)
    ) {
      return true;
    }
  }
  return false;
}
