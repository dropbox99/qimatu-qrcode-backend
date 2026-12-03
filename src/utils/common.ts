import crypto from "crypto";

// Unambiguous uppercase alphanumeric characters (excludes 0/O, 1/I/L)
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function generateDraftCode(): string {
  const bytes = crypto.randomBytes(6);
  let suffix = "";
  for (let i = 0; i < 6; i++) {
    suffix += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `QMT-${suffix}`;
}

export function normalizeDraftCode(input: string): string {
  const cleaned = input.trim().toUpperCase().replace(/\s+/g, "");
  if (cleaned.startsWith("QMT-")) return cleaned;
  if (cleaned.startsWith("QMT") && cleaned.length === 9) {
    return `QMT-${cleaned.slice(3)}`;
  }
  if (/^[A-Z0-9]{6}$/.test(cleaned)) {
    return `QMT-${cleaned}`;
  }
  return cleaned;
}

export function generateOrderNumber(): string {
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const bytes = crypto.randomBytes(4);
  let rand = "";
  for (let i = 0; i < 4; i++) {
    rand += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `QMT-${yy}${mm}${dd}-${rand}`;
}

export function generateRawToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString("hex");
}

export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function formatMoney(amount: number, currencyCode = "IDR"): string {
  if (currencyCode === "IDR") {
    return `Rp ${Math.round(amount).toLocaleString("id-ID")}`;
  }
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currencyCode,
  }).format(amount);
}

export function formatBpsPercent(bps: number): string {
  const pct = bps / 100;
  return Number.isInteger(pct) ? `${pct}%` : `${pct.toFixed(2)}%`;
}

export function formatQueueNumber(queueNumber: number): string {
  return `#${String(queueNumber).padStart(3, "0")}`;
}

export function getStartOfLocalDay(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
