import { Router } from "express";
import { z } from "zod";
import { env } from "../config/env";
import { CASHIER_SESSION_COOKIE } from "../utils/constants";
import {
  clearCashierCookie,
  createCashierSession,
  getCashierSession,
  requireCashierAuth,
  revokeCashierSession,
  setCashierCookie,
  verifyCashierCredentials,
} from "../services/auth.service";
import {
  getDraftByCode,
  getOrderDualOutputs,
  getTodayPaidOrders,
  initiateDraftQrisPayment,
  markOrderPaid,
  payDraftWithCash,
  pollOrderPaymentStatus,
} from "../services/order.service";
import { dispatchOptionalEscPosPrint } from "../services/printer.service";
import { generateQrDataUrl, generateQrSvg } from "../services/qr.service";

const router = Router();

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

router.post("/login", async (req, res, next) => {
  try {
    const { username, password } = loginSchema.parse(req.body);
    if (!verifyCashierCredentials(username, password)) {
      res.status(401).json({ error: "Invalid cashier username or password." });
      return;
    }
    const { rawToken, expiresAt } = await createCashierSession(username.trim());
    setCashierCookie(res, rawToken, expiresAt);
    res.json({ authenticated: true, username: username.trim() });
  } catch (err) {
    next(err);
  }
});

router.post("/logout", async (req, res, next) => {
  try {
    const rawToken = req.cookies?.[CASHIER_SESSION_COOKIE] as string | undefined;
    if (rawToken) {
      await revokeCashierSession(rawToken);
    }
    clearCashierCookie(res);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.get("/me", async (req, res, next) => {
  try {
    const rawToken = req.cookies?.[CASHIER_SESSION_COOKIE] as string | undefined;
    const session = await getCashierSession(rawToken);
    if (!session) {
      res.json({ authenticated: false });
      return;
    }
    res.json({ authenticated: true, username: session.username });
  } catch (err) {
    next(err);
  }
});

// Everything below requires cashier login
router.use(requireCashierAuth);

router.get("/drafts/:code", async (req, res, next) => {
  try {
    const result = await getDraftByCode(req.params.code, false);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

const cashCheckoutSchema = z.object({
  draftCode: z.string().min(4),
  cashReceivedAmount: z.number().nonnegative(),
});

router.post("/orders/cash", async (req, res, next) => {
  try {
    const { draftCode, cashReceivedAmount } = cashCheckoutSchema.parse(req.body);
    const result = await payDraftWithCash(draftCode, cashReceivedAmount);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

const qrisCheckoutSchema = z.object({
  draftCode: z.string().min(4),
});

router.post("/orders/qris", async (req, res, next) => {
  try {
    const { draftCode } = qrisCheckoutSchema.parse(req.body);
    const result = await initiateDraftQrisPayment(draftCode);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

router.get("/orders/:orderNumber/status", async (req, res, next) => {
  try {
    const result = await pollOrderPaymentStatus(req.params.orderNumber);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Allows completing QRIS payment in sandbox/demo mode when Midtrans is not in production
router.post("/orders/:orderNumber/confirm-qris", async (req, res, next) => {
  try {
    if (env.MIDTRANS_IS_PRODUCTION) {
      res.status(403).json({
        error: "Manual QRIS confirmation is disabled in Midtrans production mode.",
      });
      return;
    }
    const result = await markOrderPaid(req.params.orderNumber, `MANUAL-QRIS-${Date.now()}`);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get("/orders/today", async (_req, res, next) => {
  try {
    const result = await getTodayPaidOrders();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get("/orders/:orderNumber/outputs", async (req, res, next) => {
  try {
    const result = await getOrderDualOutputs(req.params.orderNumber);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

const printBodySchema = z.object({
  target: z.enum(["CUSTOMER_BILL", "KITCHEN_NOTE", "BOTH"]).default("BOTH"),
});

router.post("/orders/:orderNumber/print", async (req, res, next) => {
  try {
    const { target } = printBodySchema.parse(req.body ?? {});
    const { outputs } = await getOrderDualOutputs(req.params.orderNumber);
    const printerStatus = await dispatchOptionalEscPosPrint(outputs, target);
    res.json({ ok: true, printerStatus });
  } catch (err) {
    next(err);
  }
});

router.get("/entrance-qr", async (req, res, next) => {
  try {
    const customUrl = typeof req.query.url === "string" ? req.query.url.trim() : "";
    const menuUrl = customUrl || `${env.FRONTEND_URL}/menu`;
    const [qrSvg, qrDataUrl] = await Promise.all([
      generateQrSvg(menuUrl),
      generateQrDataUrl(menuUrl),
    ]);
    res.json({ menuUrl, qrSvg, qrDataUrl });
  } catch (err) {
    next(err);
  }
});

export default router;
