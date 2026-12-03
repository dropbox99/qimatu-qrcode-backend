import { Router } from "express";
import { z } from "zod";
import { ORDER_TYPES } from "../utils/constants";
import {
  createOrUpdateDraft,
  getDraftByCode,
  getMenuCatalog,
  handleMidtransWebhookNotification,
} from "../services/order.service";
import { verifyMidtransWebhookSignature } from "../services/midtrans.service";

const router = Router();

const draftBodySchema = z.object({
  orderType: z.enum(ORDER_TYPES),
  customerName: z.string().max(80).optional().nullable(),
  customerNotes: z.string().max(300).optional().nullable(),
  items: z
    .array(
      z.object({
        menuItemId: z.string().uuid(),
        quantity: z.number().int().min(1).max(50),
        selectedOptionIds: z.array(z.string().uuid()).default([]),
        specialInstructions: z.string().max(200).optional().nullable(),
      })
    )
    .min(1, "Cart cannot be empty"),
});

router.get("/health", (_req, res) => {
  res.json({ ok: true, service: "qimatu-qrcode-backend", timestamp: new Date().toISOString() });
});

router.get("/menu", async (_req, res, next) => {
  try {
    const catalog = await getMenuCatalog();
    res.json(catalog);
  } catch (err) {
    next(err);
  }
});

router.post("/drafts", async (req, res, next) => {
  try {
    const parsed = draftBodySchema.parse(req.body);
    const result = await createOrUpdateDraft(parsed);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

router.put("/drafts/:code", async (req, res, next) => {
  try {
    const parsed = draftBodySchema.parse(req.body);
    const result = await createOrUpdateDraft(parsed, req.params.code);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get("/drafts/:code", async (req, res, next) => {
  try {
    const result = await getDraftByCode(req.params.code, true);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post("/payments/midtrans/webhook", async (req, res, next) => {
  try {
    const body = req.body as {
      order_id?: string;
      status_code?: string;
      gross_amount?: string;
      signature_key?: string;
      transaction_status?: string;
      fraud_status?: string;
      transaction_id?: string;
    };

    if (!body.order_id || !body.status_code || !body.gross_amount || !body.signature_key) {
      res.status(400).json({ error: "Invalid Midtrans webhook payload." });
      return;
    }

    const valid = verifyMidtransWebhookSignature({
      orderId: body.order_id,
      statusCode: body.status_code,
      grossAmount: body.gross_amount,
      signatureKey: body.signature_key,
    });

    if (!valid) {
      res.status(403).json({ error: "Invalid Midtrans signature." });
      return;
    }

    const result = await handleMidtransWebhookNotification({
      order_id: body.order_id,
      status_code: body.status_code,
      gross_amount: body.gross_amount,
      transaction_status: body.transaction_status ?? "",
      fraud_status: body.fraud_status,
      transaction_id: body.transaction_id,
    });

    res.json({ ok: true, ...result });
  } catch (err) {
    next(err);
  }
});

export default router;
