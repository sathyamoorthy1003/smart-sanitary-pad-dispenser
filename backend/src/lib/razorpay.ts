import crypto from 'crypto';
import Razorpay from 'razorpay';
import { env } from '../config/env';

let razorpayInstance: Razorpay | null = null;

export function getRazorpayClient(): Razorpay {
  if (!razorpayInstance) {
    razorpayInstance = new Razorpay({
      key_id: env.RAZORPAY_KEY_ID,
      key_secret: env.RAZORPAY_KEY_SECRET,
    });
  }
  return razorpayInstance;
}

/**
 * Verifies Razorpay Standard Web Checkout signature:
 * HMAC-SHA256(order_id + "|" + payment_id, RAZORPAY_KEY_SECRET)
 */
export function verifyRazorpayPaymentSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret?: string;
}): boolean {
  const secret = params.keySecret ?? env.RAZORPAY_KEY_SECRET;
  if (!params.orderId || !params.paymentId || !params.signature || !secret) {
    return false;
  }

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(`${params.orderId}|${params.paymentId}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const providedBuf = Buffer.from(params.signature.trim(), 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Verifies Razorpay signed webhook payload against X-Razorpay-Signature header.
 */
export function verifyRazorpayWebhookSignature(params: {
  rawBody: string | Buffer;
  signature: string;
  webhookSecret?: string;
}): boolean {
  const secret = params.webhookSecret ?? env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || !params.signature) {
    return false;
  }

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(params.rawBody)
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const providedBuf = Buffer.from(params.signature.trim(), 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Extracts HTTP status code from Razorpay SDK error objects for accurate 401 vs 500 handling.
 */
export function extractRazorpayErrorStatus(error: unknown): { statusCode: number; message: string } {
  if (error && typeof error === 'object') {
    const errObj = error as {
      statusCode?: number;
      error?: { description?: string; code?: string };
      message?: string;
    };
    const statusCode = errObj.statusCode ?? 500;
    const message = errObj.error?.description || errObj.message || 'Razorpay gateway error';
    return { statusCode, message };
  }
  return { statusCode: 500, message: 'Unknown Razorpay gateway error' };
}
