import crypto from 'crypto';
import {
  DeviceOperationalStatus,
  NotificationSeverity,
  NotificationType,
  PaymentStatus,
  Prisma,
  QrSessionStatus,
  RefundStatus,
} from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../lib/prisma';
import {
  extractRazorpayErrorStatus,
  getRazorpayClient,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from '../lib/razorpay';
import { emitAdminEvent, emitCustomerEvent } from '../lib/websocket';
import { getAuthoritativeDevicePricePaise } from './priceService';
import { authorizeDispenseForPaidTransaction } from './dispenseService';
import { createNotification } from './notificationService';
import { writeAuditLog } from './auditService';

/**
 * Initiates a dynamic transaction-specific payment session for a dispenser (Customer QR scan flow).
 * Always uses the current authoritative database price for the device.
 */
export async function initiateDispenserPaymentSession(deviceCode: string) {
  const device = await prisma.device.findUnique({
    where: { deviceCode },
    include: {
      product: true,
      inventory: true,
    },
  });

  if (!device) {
    throw Object.assign(new Error(`Dispenser '${deviceCode}' not found`), { statusCode: 404 });
  }

  if (!device.isActive || device.status === DeviceOperationalStatus.RETIRED) {
    throw Object.assign(new Error(`Dispenser '${deviceCode}' is currently inactive`), {
      statusCode: 400,
    });
  }

  const thresholdCutoff = new Date(Date.now() - env.DEVICE_OFFLINE_THRESHOLD_SECONDS * 1000);
  const isActuallyOnline =
    device.isOnline && (!device.lastSeenAt || device.lastSeenAt >= thresholdCutoff);

  if (!isActuallyOnline) {
    throw Object.assign(
      new Error(`Dispenser '${deviceCode}' is currently offline. Please try another machine.`),
      { statusCode: 503 }
    );
  }

  if (device.inventory && device.inventory.currentStock <= 0) {
    throw Object.assign(new Error(`Dispenser '${deviceCode}' is out of stock`), {
      statusCode: 409,
    });
  }

  // Always retrieve authoritative current price in paise
  const { pricePaise, currency } = await getAuthoritativeDevicePricePaise(device.id);
  if (pricePaise < 100) {
    throw Object.assign(new Error('Configured device price must be at least 100 paise (₹1.00)'), {
      statusCode: 400,
    });
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + env.PAYMENT_SESSION_TTL_SECONDS * 1000);
  const sessionToken = `QRS-${device.deviceCode}-${crypto.randomBytes(8).toString('hex')}`;
  const transactionRef = `TXN-${device.deviceCode}-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const razorpay = getRazorpayClient();

  let order: { id: string; amount: number; currency: string };
  try {
    const createdOrder = await razorpay.orders.create({
      amount: pricePaise,
      currency,
      receipt: transactionRef,
      notes: {
        deviceId: device.id,
        deviceCode: device.deviceCode,
        sessionToken,
        productName: device.product.name,
      },
    });
    order = {
      id: createdOrder.id,
      amount: Number(createdOrder.amount),
      currency: createdOrder.currency,
    };
  } catch (err) {
    const { statusCode, message } = extractRazorpayErrorStatus(err);
    throw Object.assign(new Error(`Razorpay order creation failed: ${message}`), { statusCode });
  }

  // Optional Razorpay Dynamic UPI QR Code (if enabled on the Razorpay account)
  let razorpayQrId: string | null = null;
  let razorpayQrImage: string | null = null;
  try {
    // Razorpay requires close_by to be at least 15 minutes (900s) in the future
    const closeByUnix = Math.floor(Date.now() / 1000) + Math.max(960, env.PAYMENT_SESSION_TTL_SECONDS);
    const qrResp = await razorpay.qrCode.create({
      type: 'upi_qr',
      name: `${device.deviceCode} - ${device.product.name}`.slice(0, 80),
      usage: 'single_use',
      fixed_amount: true,
      payment_amount: pricePaise,
      description: `Dispenser ${device.deviceCode} (${transactionRef})`.slice(0, 255),
      close_by: closeByUnix,
      notes: {
        deviceId: device.id,
        deviceCode: device.deviceCode,
        razorpayOrderId: order.id,
        transactionRef,
      },
    });
    razorpayQrId = qrResp.id;
    razorpayQrImage = qrResp.image_url || null;
  } catch {
    // Graceful fallback: Razorpay Standard Web Checkout (UPI/QR/Intent inside modal) remains fully operational
  }

  const created = await prisma.$transaction(async (tx) => {
    const qrSession = await tx.qrPaymentSession.create({
      data: {
        sessionToken,
        deviceId: device.id,
        amountPaise: pricePaise,
        currency,
        razorpayOrderId: order.id,
        razorpayQrId,
        razorpayQrImage,
        status: QrSessionStatus.ACTIVE,
        expiresAt,
      },
    });

    const transaction = await tx.paymentTransaction.create({
      data: {
        transactionRef,
        qrSessionId: qrSession.id,
        deviceId: device.id,
        productId: device.productId,
        productNameSnapshot: device.product.name,
        amountPaise: pricePaise,
        currency,
        razorpayOrderId: order.id,
        status: PaymentStatus.PAYMENT_PENDING,
      },
    });

    await tx.device.update({
      where: { id: device.id },
      data: { status: DeviceOperationalStatus.PAYMENT_PENDING },
    });

    return { qrSession, transaction };
  });

  emitAdminEvent('payment:updated', {
    transactionId: created.transaction.id,
    transactionRef: created.transaction.transactionRef,
    deviceCode: device.deviceCode,
    amountPaise: pricePaise,
    status: PaymentStatus.PAYMENT_PENDING,
  });

  return {
    sessionId: created.qrSession.id,
    sessionToken: created.qrSession.sessionToken,
    transactionId: created.transaction.id,
    transactionRef: created.transaction.transactionRef,
    key_id: env.RAZORPAY_KEY_ID,
    order_id: order.id,
    amount: order.amount,
    currency: order.currency,
    expiresAt: expiresAt.toISOString(),
    razorpayQrId,
    razorpayQrImage,
    device: {
      id: device.id,
      deviceCode: device.deviceCode,
      name: device.name,
      location: device.location,
      productName: device.product.name,
      unitLabel: device.product.unitLabel,
    },
  };
}

/**
 * Standard Web Checkout Order Creation endpoint handler:
 * POST /api/create-order
 */
export async function createRazorpayOrder(params: {
  amount?: number;
  currency?: string;
  receipt?: string;
  deviceCode?: string;
}) {
  if (params.deviceCode) {
    return initiateDispenserPaymentSession(params.deviceCode);
  }

  const amount = Number(params.amount);
  if (!Number.isInteger(amount) || amount < 100) {
    throw Object.assign(new Error('Amount must be at least 100 paise'), { statusCode: 400 });
  }

  const currency = (params.currency || 'INR').toUpperCase();
  const receipt = params.receipt || `rcpt_${Date.now()}`;

  const razorpay = getRazorpayClient();
  try {
    const order = await razorpay.orders.create({
      amount,
      currency,
      receipt,
    });
    return {
      key_id: env.RAZORPAY_KEY_ID,
      order_id: order.id,
      amount: Number(order.amount),
      currency: order.currency,
    };
  } catch (err) {
    const { statusCode, message } = extractRazorpayErrorStatus(err);
    throw Object.assign(new Error(message), { statusCode });
  }
}

/**
 * Verifies Razorpay Standard Web Checkout signature AND cross-checks Razorpay API payment amount/status
 * before marking a transaction PAID and authorizing ESP32 dispensing.
 */
export async function verifyCheckoutPayment(params: {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}) {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = params;

  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    throw Object.assign(
      new Error('Missing required fields: razorpay_order_id, razorpay_payment_id, razorpay_signature'),
      { statusCode: 400 }
    );
  }

  const signatureValid = verifyRazorpayPaymentSignature({
    orderId: razorpay_order_id,
    paymentId: razorpay_payment_id,
    signature: razorpay_signature,
  });

  if (!signatureValid) {
    // Never mark paid when signature fails
    throw Object.assign(new Error('Invalid payment signature'), { statusCode: 400 });
  }

  const txn = await prisma.paymentTransaction.findUnique({
    where: { razorpayOrderId: razorpay_order_id },
    include: { device: true, qrSession: true, dispensingCommand: true },
  });

  // If standalone checkout order (no dispenser session attached), signature verification succeeds directly
  if (!txn) {
    return {
      verified: true,
      order_id: razorpay_order_id,
      payment_id: razorpay_payment_id,
    };
  }

  if (txn.status === PaymentStatus.PAID) {
    // Idempotent response; ensure dispense authorization exists without duplicating
    const cmd = txn.dispensingCommand ?? (await authorizeDispenseForPaidTransaction(txn.id));
    return {
      verified: true,
      alreadyProcessed: true,
      transactionId: txn.id,
      transactionRef: txn.transactionRef,
      status: txn.status,
      dispenseCommandId: cmd.id,
      dispenseStatus: cmd.status,
    };
  }

  // Never trust frontend callback alone: fetch payment state directly from Razorpay API
  const razorpay = getRazorpayClient();
  let rzpPayment: { id: string; order_id?: string; amount: number; currency: string; status: string; method?: string };
  try {
    const fetched = await razorpay.payments.fetch(razorpay_payment_id);
    rzpPayment = {
      id: fetched.id,
      order_id: fetched.order_id,
      amount: Number(fetched.amount),
      currency: fetched.currency,
      status: fetched.status,
      method: fetched.method,
    };
  } catch (err) {
    const { statusCode, message } = extractRazorpayErrorStatus(err);
    throw Object.assign(new Error(`Unable to verify payment with Razorpay API: ${message}`), {
      statusCode,
    });
  }

  if (
    rzpPayment.order_id !== txn.razorpayOrderId ||
    rzpPayment.amount !== txn.amountPaise ||
    rzpPayment.currency !== txn.currency
  ) {
    await prisma.paymentTransaction.update({
      where: { id: txn.id },
      data: {
        status: PaymentStatus.PAYMENT_FAILED,
        failureReason: `Payment mismatch: expected ${txn.amountPaise} ${txn.currency}, got ${rzpPayment.amount} ${rzpPayment.currency}`,
      },
    });
    throw Object.assign(new Error('Payment amount or order reference mismatch'), { statusCode: 400 });
  }

  if (rzpPayment.status !== 'captured' && rzpPayment.status !== 'authorized') {
    throw Object.assign(new Error(`Payment not completed on gateway (status: ${rzpPayment.status})`), {
      statusCode: 400,
    });
  }

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.paymentTransaction.update({
      where: { id: txn.id },
      data: {
        status: PaymentStatus.PAID,
        razorpayPaymentId: razorpay_payment_id,
        razorpaySignature: razorpay_signature,
        paymentMethod: rzpPayment.method || 'upi',
        paidAt: now,
      },
    });

    if (txn.qrSessionId) {
      await tx.qrPaymentSession.update({
        where: { id: txn.qrSessionId },
        data: {
          status: QrSessionStatus.PAID,
          completedAt: now,
        },
      });
    }
  });

  await createNotification({
    type: NotificationType.PAYMENT_SUCCESS,
    severity: NotificationSeverity.SUCCESS,
    title: `Payment Received: ${txn.device.deviceCode}`,
    message: `₹${(txn.amountPaise / 100).toFixed(2)} paid via ${rzpPayment.method || 'UPI'} (${txn.transactionRef}).`,
    deviceId: txn.deviceId,
    metadata: { transactionId: txn.id, paymentId: razorpay_payment_id, amountPaise: txn.amountPaise },
  });

  const paymentBroadcast = {
    transactionId: txn.id,
    transactionRef: txn.transactionRef,
    deviceId: txn.deviceId,
    deviceCode: txn.device.deviceCode,
    amountPaise: txn.amountPaise,
    status: PaymentStatus.PAID,
    paymentMethod: rzpPayment.method || 'upi',
    paidAt: now.toISOString(),
  };
  emitAdminEvent('payment:updated', paymentBroadcast);
  if (txn.qrSessionId) {
    emitCustomerEvent(`session:${txn.qrSessionId}`, 'payment:updated', paymentBroadcast);
  }
  emitCustomerEvent(`order:${txn.razorpayOrderId}`, 'payment:updated', paymentBroadcast);

  const cmd = await authorizeDispenseForPaidTransaction(txn.id);

  return {
    verified: true,
    transactionId: txn.id,
    transactionRef: txn.transactionRef,
    status: PaymentStatus.PAID,
    dispenseCommandId: cmd.id,
    dispenseStatus: cmd.status,
  };
}

/**
 * Processes Razorpay signed webhooks with signature verification & duplicate event idempotency.
 */
export async function processRazorpayWebhook(params: {
  rawBody: Buffer | string;
  signature: string;
  eventIdHeader?: string;
  payload: Record<string, unknown>;
}) {
  const sigValid = verifyRazorpayWebhookSignature({
    rawBody: params.rawBody,
    signature: params.signature,
  });

  const eventType = String(params.payload.event || 'unknown');
  const entityPayload = (params.payload.payload as Record<string, Record<string, Record<string, unknown>>>) || {};
  const paymentEntity = entityPayload?.payment?.entity;
  const orderEntity = entityPayload?.order?.entity;
  const qrEntity = entityPayload?.qr_code?.entity;
  const refundEntity = entityPayload?.refund?.entity;

  const razorpayOrderId =
    (paymentEntity?.order_id as string | undefined) ||
    (orderEntity?.id as string | undefined) ||
    ((qrEntity?.notes as Record<string, unknown> | undefined)?.razorpayOrderId as string | undefined) ||
    null;

  const razorpayPaymentId = (paymentEntity?.id as string | undefined) || null;
  const uniqueEventId =
    params.eventIdHeader ||
    crypto
      .createHash('sha256')
      .update(`${eventType}:${razorpayOrderId || ''}:${razorpayPaymentId || ''}:${String(params.payload.created_at || '')}`)
      .digest('hex');

  if (!sigValid) {
    await prisma.razorpayWebhookEvent.create({
      data: {
        razorpayEventId: `invalid_${uniqueEventId}_${Date.now()}`,
        eventType,
        razorpayOrderId,
        razorpayPaymentId,
        signatureValid: false,
        processed: false,
        processingNote: 'Rejected due to invalid X-Razorpay-Signature',
        payload: params.payload as Prisma.InputJsonValue,
      },
    });
    throw Object.assign(new Error('Invalid webhook signature'), { statusCode: 400 });
  }

  // Idempotent duplicate webhook detection
  const existingEvent = await prisma.razorpayWebhookEvent.findUnique({
    where: { razorpayEventId: uniqueEventId },
  });
  if (existingEvent) {
    return { duplicate: true, eventId: uniqueEventId };
  }

  const webhookRecord = await prisma.razorpayWebhookEvent.create({
    data: {
      razorpayEventId: uniqueEventId,
      eventType,
      razorpayOrderId,
      razorpayPaymentId,
      signatureValid: true,
      processed: false,
      payload: params.payload as Prisma.InputJsonValue,
    },
  });

  let processingNote = 'Event logged';

  if (
    (eventType === 'payment.captured' || eventType === 'order.paid' || eventType === 'qr_code.credited') &&
    razorpayOrderId
  ) {
    const txn = await prisma.paymentTransaction.findUnique({
      where: { razorpayOrderId },
      include: { device: true },
    });

    if (!txn) {
      processingNote = `No transaction found for order ${razorpayOrderId}`;
    } else if (txn.status === PaymentStatus.PAID) {
      await authorizeDispenseForPaidTransaction(txn.id);
      processingNote = 'Transaction already PAID; ensured dispense authorization';
    } else {
      const entityAmount = Number(paymentEntity?.amount ?? orderEntity?.amount ?? txn.amountPaise);
      const entityCurrency = String(paymentEntity?.currency ?? orderEntity?.currency ?? txn.currency);
      if (entityAmount !== txn.amountPaise || entityCurrency !== txn.currency) {
        await prisma.paymentTransaction.update({
          where: { id: txn.id },
          data: {
            status: PaymentStatus.PAYMENT_FAILED,
            failureReason: `Webhook amount mismatch: expected ${txn.amountPaise}, received ${entityAmount}`,
          },
        });
        processingNote = 'Amount mismatch detected';
      } else {
        const now = new Date();
        await prisma.$transaction(async (tx) => {
          await tx.paymentTransaction.update({
            where: { id: txn.id },
            data: {
              status: PaymentStatus.PAID,
              razorpayPaymentId: razorpayPaymentId ?? txn.razorpayPaymentId,
              paymentMethod: (paymentEntity?.method as string | undefined) || 'upi',
              paidAt: now,
            },
          });

          if (txn.qrSessionId) {
            await tx.qrPaymentSession.update({
              where: { id: txn.qrSessionId },
              data: { status: QrSessionStatus.PAID, completedAt: now },
            });
          }
        });

        await createNotification({
          type: NotificationType.PAYMENT_SUCCESS,
          severity: NotificationSeverity.SUCCESS,
          title: `Webhook Payment Confirmed: ${txn.device.deviceCode}`,
          message: `₹${(txn.amountPaise / 100).toFixed(2)} verified via Razorpay webhook (${txn.transactionRef}).`,
          deviceId: txn.deviceId,
          metadata: { transactionId: txn.id, eventType },
        });

        emitAdminEvent('payment:updated', {
          transactionId: txn.id,
          transactionRef: txn.transactionRef,
          deviceCode: txn.device.deviceCode,
          status: PaymentStatus.PAID,
        });
        if (txn.qrSessionId) {
          emitCustomerEvent(`session:${txn.qrSessionId}`, 'payment:updated', {
            transactionId: txn.id,
            status: PaymentStatus.PAID,
          });
        }
        emitCustomerEvent(`order:${txn.razorpayOrderId}`, 'payment:updated', {
          transactionId: txn.id,
          status: PaymentStatus.PAID,
        });

        await authorizeDispenseForPaidTransaction(txn.id);
        processingNote = 'Payment verified and dispense authorized';
      }
    }
  } else if (eventType === 'payment.failed' && razorpayOrderId) {
    const txn = await prisma.paymentTransaction.findUnique({
      where: { razorpayOrderId },
      include: { device: true },
    });
    if (txn && txn.status !== PaymentStatus.PAID) {
      const reason =
        (paymentEntity?.error_description as string | undefined) || 'Payment failed at gateway';
      await prisma.paymentTransaction.update({
        where: { id: txn.id },
        data: {
          status: PaymentStatus.PAYMENT_FAILED,
          razorpayPaymentId: razorpayPaymentId ?? txn.razorpayPaymentId,
          failureReason: reason,
        },
      });
      await createNotification({
        type: NotificationType.PAYMENT_FAILED,
        severity: NotificationSeverity.WARNING,
        title: `Payment Failed: ${txn.device.deviceCode}`,
        message: `${txn.transactionRef} failed: ${reason}`,
        deviceId: txn.deviceId,
      });
      emitAdminEvent('payment:updated', {
        transactionId: txn.id,
        status: PaymentStatus.PAYMENT_FAILED,
      });
      processingNote = 'Marked transaction PAYMENT_FAILED';
    }
  } else if ((eventType === 'refund.processed' || eventType === 'refund.failed') && refundEntity?.id) {
    const refund = await prisma.refundRecord.findUnique({
      where: { razorpayRefundId: String(refundEntity.id) },
    });
    if (refund) {
      const isOk = eventType === 'refund.processed';
      await prisma.$transaction(async (tx) => {
        await tx.refundRecord.update({
          where: { id: refund.id },
          data: {
            status: isOk ? RefundStatus.PROCESSED : RefundStatus.FAILED,
            processedAt: isOk ? new Date() : null,
          },
        });
        await tx.paymentTransaction.update({
          where: { id: refund.transactionId },
          data: {
            status: isOk ? PaymentStatus.REFUNDED : PaymentStatus.PAID,
            reconciliationNeeded: !isOk,
          },
        });
      });
      processingNote = `Updated refund status (${eventType})`;
    }
  }

  await prisma.razorpayWebhookEvent.update({
    where: { id: webhookRecord.id },
    data: {
      processed: true,
      processingNote,
      processedAt: new Date(),
    },
  });

  return { duplicate: false, eventId: uniqueEventId, processingNote };
}

/**
 * Initiates a Razorpay refund for a failed/unfulfilled paid transaction.
 */
export async function initiateTransactionRefund(params: {
  transactionId: string;
  reason: string;
  actorId?: string;
  actorEmail?: string;
  ipAddress?: string;
}) {
  const txn = await prisma.paymentTransaction.findUnique({
    where: { id: params.transactionId },
    include: { device: true },
  });

  if (!txn) {
    throw Object.assign(new Error('Transaction not found'), { statusCode: 404 });
  }
  if (!txn.razorpayPaymentId || txn.status !== PaymentStatus.PAID) {
    throw Object.assign(new Error('Only PAID transactions with a Razorpay payment ID can be refunded'), {
      statusCode: 400,
    });
  }

  const razorpay = getRazorpayClient();
  let rzpRefund: { id: string; status?: string };
  try {
    rzpRefund = await razorpay.payments.refund(txn.razorpayPaymentId, {
      amount: txn.amountPaise,
      notes: { reason: params.reason, transactionRef: txn.transactionRef },
    });
  } catch (err) {
    const { statusCode, message } = extractRazorpayErrorStatus(err);
    throw Object.assign(new Error(`Razorpay refund failed: ${message}`), { statusCode });
  }

  const refundRecord = await prisma.$transaction(async (tx) => {
    const rec = await tx.refundRecord.create({
      data: {
        transactionId: txn.id,
        razorpayRefundId: rzpRefund.id,
        amountPaise: txn.amountPaise,
        reason: params.reason,
        status: rzpRefund.status === 'processed' ? RefundStatus.PROCESSED : RefundStatus.PENDING,
        initiatedById: params.actorId,
        processedAt: rzpRefund.status === 'processed' ? new Date() : null,
      },
    });

    await tx.paymentTransaction.update({
      where: { id: txn.id },
      data: {
        status:
          rzpRefund.status === 'processed' ? PaymentStatus.REFUNDED : PaymentStatus.REFUND_PENDING,
        reconciliationNeeded: false,
      },
    });

    return rec;
  });

  await writeAuditLog({
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: 'REFUND_INITIATED',
    entityType: 'RefundRecord',
    entityId: refundRecord.id,
    ipAddress: params.ipAddress,
    details: {
      transactionRef: txn.transactionRef,
      razorpayRefundId: rzpRefund.id,
      amountPaise: txn.amountPaise,
      reason: params.reason,
    },
  });

  await createNotification({
    type: NotificationType.REFUND_UPDATE,
    severity: NotificationSeverity.INFO,
    title: `Refund Initiated: ${txn.transactionRef}`,
    message: `Refund of ₹${(txn.amountPaise / 100).toFixed(2)} initiated (${rzpRefund.id}).`,
    deviceId: txn.deviceId,
  });

  return refundRecord;
}
