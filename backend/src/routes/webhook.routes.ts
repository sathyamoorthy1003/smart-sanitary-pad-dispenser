import express, { Router } from 'express';
import { processRazorpayWebhook } from '../services/paymentService';

const router = Router();

/**
 * Razorpay signed webhook endpoint.
 * Mounted with express.raw({ type: 'application/json' }) so HMAC signature verification
 * runs against the exact raw request body bytes.
 */
router.post(
  '/razorpay',
  express.raw({ type: 'application/json' }),
  async (req, res) => {
    const signature = (req.headers['x-razorpay-signature'] as string | undefined) || '';
    const eventIdHeader = req.headers['x-razorpay-event-id'] as string | undefined;
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
    } catch {
      res.status(400).json({ error: 'Invalid JSON webhook body' });
      return;
    }

    try {
      const result = await processRazorpayWebhook({
        rawBody,
        signature,
        eventIdHeader,
        payload,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      const statusCode = (err as { statusCode?: number }).statusCode ?? 400;
      res.status(statusCode).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Webhook processing failed',
      });
    }
  }
);

export default router;
