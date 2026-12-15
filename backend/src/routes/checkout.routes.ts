import { Router } from 'express';
import { z } from 'zod';
import { DeviceOperationalStatus } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../lib/prisma';
import { checkoutLimiter } from '../middleware/rateLimit';
import { validateBody } from '../middleware/validate';
import { getAuthoritativeDevicePricePaise } from '../services/priceService';
import {
  createRazorpayOrder,
  initiateDispenserPaymentSession,
  verifyCheckoutPayment,
} from '../services/paymentService';

const router = Router();

/**
 * Public product catalog & live dispenser pricing for storefront/compliance verification.
 */
router.get('/public/catalog', async (_req, res, next) => {
  try {
    const products = await prisma.product.findMany({
      orderBy: { defaultPricePaise: 'asc' },
      include: {
        devices: {
          where: { isActive: true, status: { not: DeviceOperationalStatus.RETIRED } },
          select: { id: true, deviceCode: true, location: true },
          take: 1,
        },
      },
    });

    const items = await Promise.all(
      products.map(async (product) => {
        const linkedDevice = product.devices[0] || null;
        let pricePaise = product.defaultPricePaise;
        let currency = 'INR';
        if (linkedDevice) {
          const authPrice = await getAuthoritativeDevicePricePaise(linkedDevice.id);
          pricePaise = authPrice.pricePaise;
          currency = authPrice.currency;
        }
        return {
          id: product.id,
          sku: product.sku,
          name: product.name,
          description: product.description,
          unitLabel: product.unitLabel,
          pricePaise,
          priceInr: Number((pricePaise / 100).toFixed(2)),
          currency,
          sampleDeviceCode: linkedDevice?.deviceCode ?? null,
          sampleLocation: linkedDevice?.location ?? null,
        };
      })
    );

    res.json({ products: items });
  } catch (err) {
    next(err);
  }
});

/**
 * Customer scan landing info: returns device location, product, and authoritative current price.
 */
router.get('/public/devices/:deviceCode', async (req, res, next) => {
  try {
    const deviceCode = req.params.deviceCode.trim();
    const device = await prisma.device.findUnique({
      where: { deviceCode },
      include: {
        product: true,
        inventory: true,
      },
    });

    if (!device || device.status === DeviceOperationalStatus.RETIRED) {
      res.status(404).json({ error: `Dispenser '${deviceCode}' not found` });
      return;
    }

    const thresholdCutoff = new Date(Date.now() - env.DEVICE_OFFLINE_THRESHOLD_SECONDS * 1000);
    const isActuallyOnline =
      device.isActive &&
      device.isOnline &&
      (!device.lastSeenAt || device.lastSeenAt >= thresholdCutoff);

    const { pricePaise, currency } = await getAuthoritativeDevicePricePaise(device.id);
    const stockCount = device.inventory?.currentStock ?? null;

    res.json({
      device: {
        deviceCode: device.deviceCode,
        name: device.name,
        location: device.location,
        floorOrZone: device.floorOrZone,
        isActive: device.isActive,
        isOnline: isActuallyOnline,
        status: isActuallyOnline ? device.status : DeviceOperationalStatus.OFFLINE,
        inStock: stockCount === null ? true : stockCount > 0,
        remainingStock: stockCount,
        product: {
          name: device.product.name,
          description: device.product.description,
          unitLabel: device.product.unitLabel,
        },
        pricePaise,
        priceInr: Number((pricePaise / 100).toFixed(2)),
        currency,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Customer initiates dynamic QR / Razorpay checkout session for a specific dispenser.
 */
router.post('/public/devices/:deviceCode/initiate', checkoutLimiter, async (req, res) => {
  try {
    const result = await initiateDispenserPaymentSession(req.params.deviceCode.trim());
    res.status(201).json(result);
  } catch (err) {
    const statusCode = (err as { statusCode?: number }).statusCode ?? 500;
    res.status(statusCode).json({
      error: err instanceof Error ? err.message : 'Unable to initiate payment session',
    });
  }
});

/**
 * Live status endpoint for customer page (polling fallback alongside WebSocket).
 */
router.get('/public/sessions/:sessionId/status', async (req, res) => {
  const session = await prisma.qrPaymentSession.findUnique({
    where: { id: req.params.sessionId },
    include: {
      device: { select: { deviceCode: true, location: true, status: true } },
      transaction: {
        include: {
          dispensingCommand: {
            include: {
              events: { orderBy: { reportedAt: 'desc' }, take: 5 },
            },
          },
        },
      },
    },
  });

  if (!session) {
    res.status(404).json({ error: 'Payment session not found' });
    return;
  }

  const cmd = session.transaction?.dispensingCommand;
  res.json({
    sessionId: session.id,
    sessionStatus: session.status,
    expiresAt: session.expiresAt,
    amountPaise: session.amountPaise,
    currency: session.currency,
    device: session.device,
    payment: session.transaction
      ? {
          transactionId: session.transaction.id,
          transactionRef: session.transaction.transactionRef,
          status: session.transaction.status,
          razorpayOrderId: session.transaction.razorpayOrderId,
          razorpayPaymentId: session.transaction.razorpayPaymentId,
          paidAt: session.transaction.paidAt,
          reconciliationNeeded: session.transaction.reconciliationNeeded,
          failureReason: session.transaction.failureReason,
        }
      : null,
    dispensing: cmd
      ? {
          commandId: cmd.id,
          status: cmd.status,
          sensorConfirmed: cmd.sensorConfirmed,
          collectionConfirmed: cmd.collectionConfirmed,
          failureReason: cmd.failureReason,
          completedAt: cmd.completedAt,
          latestEvents: cmd.events,
        }
      : null,
  });
});

const createOrderSchema = z.object({
  amount: z.number().int().optional(),
  currency: z.string().min(3).max(5).optional(),
  receipt: z.string().max(40).optional(),
  deviceCode: z.string().min(1).optional(),
});

/**
 * Razorpay Standard Web Checkout: POST /api/create-order
 * Creates an order via Razorpay Orders API. If deviceCode is passed, uses authoritative DB price.
 */
router.post('/create-order', checkoutLimiter, validateBody(createOrderSchema), async (req, res) => {
  try {
    const body = req.body as z.infer<typeof createOrderSchema>;
    if (!body.deviceCode && (!body.amount || body.amount < 100)) {
      res.status(400).json({ error: 'Amount must be at least 100 paise' });
      return;
    }

    const result = await createRazorpayOrder({
      amount: body.amount,
      currency: body.currency || 'INR',
      receipt: body.receipt,
      deviceCode: body.deviceCode,
    });
    res.json(result);
  } catch (err) {
    const statusCode = (err as { statusCode?: number }).statusCode ?? 500;
    const normalizedStatus = statusCode === 401 || statusCode === 400 || statusCode === 404 || statusCode === 409 || statusCode === 503 ? statusCode : 500;
    res.status(normalizedStatus).json({
      error: err instanceof Error ? err.message : 'Failed to create Razorpay order',
    });
  }
});

const verifyPaymentSchema = z.object({
  razorpay_order_id: z.string().min(1, 'razorpay_order_id is required'),
  razorpay_payment_id: z.string().min(1, 'razorpay_payment_id is required'),
  razorpay_signature: z.string().min(1, 'razorpay_signature is required'),
});

/**
 * Razorpay Standard Web Checkout: POST /api/verify-payment
 * Verifies HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET) and Razorpay API state,
 * then authorizes ESP32 dispensing idempotently.
 */
router.post('/verify-payment', checkoutLimiter, async (req, res) => {
  const parsed = verifyPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Missing or invalid payment verification fields',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  try {
    const result = await verifyCheckoutPayment(parsed.data);
    res.json(result);
  } catch (err) {
    const statusCode = (err as { statusCode?: number }).statusCode ?? 400;
    res.status(statusCode).json({
      verified: false,
      error: err instanceof Error ? err.message : 'Payment verification failed',
    });
  }
});

export default router;
