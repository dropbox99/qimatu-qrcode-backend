import crypto from "crypto";
import type { NextFunction, Request, Response } from "express";
import { and, eq, gt } from "drizzle-orm";
import { db } from "../db";
import { cashierSessions } from "../db/schema";
import { env } from "../config/env";
import { CASHIER_SESSION_COOKIE } from "../utils/constants";
import { generateRawToken, hashToken } from "../utils/common";

const SESSION_DURATION_MS = 1000 * 60 * 60 * 16; // 16 hours

function safeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyCashierCredentials(username: string, password: string): boolean {
  return (
    safeStringEqual(username.trim().toLowerCase(), env.CASHIER_USERNAME.trim().toLowerCase()) &&
    safeStringEqual(password, env.CASHIER_PASSWORD)
  );
}

export async function createCashierSession(username: string): Promise<{
  rawToken: string;
  expiresAt: Date;
}> {
  const rawToken = generateRawToken(32);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);

  await db.insert(cashierSessions).values({
    tokenHash,
    username,
    expiresAt,
  });

  return { rawToken, expiresAt };
}

export async function revokeCashierSession(rawToken: string): Promise<void> {
  const tokenHash = hashToken(rawToken);
  await db.delete(cashierSessions).where(eq(cashierSessions.tokenHash, tokenHash));
}

export async function getCashierSession(rawToken: string | undefined) {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const [session] = await db
    .select()
    .from(cashierSessions)
    .where(and(eq(cashierSessions.tokenHash, tokenHash), gt(cashierSessions.expiresAt, new Date())))
    .limit(1);
  return session ?? null;
}

export function setCashierCookie(res: Response, rawToken: string, expiresAt: Date): void {
  res.cookie(CASHIER_SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.IS_PRODUCTION,
    expires: expiresAt,
    path: "/",
  });
}

export function clearCashierCookie(res: Response): void {
  res.clearCookie(CASHIER_SESSION_COOKIE, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.IS_PRODUCTION,
    path: "/",
  });
}

export async function requireCashierAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawToken = req.cookies?.[CASHIER_SESSION_COOKIE] as string | undefined;
    const session = await getCashierSession(rawToken);
    if (!session) {
      res.status(401).json({ error: "Cashier authentication required." });
      return;
    }
    next();
  } catch (err) {
    next(err);
  }
}
