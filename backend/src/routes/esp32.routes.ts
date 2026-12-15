import { Router } from 'express';
import { z } from 'zod';
import {
  DeviceOperationalStatus,
  DispenseCommandStatus,
  DispenseEventType,
  NotificationSeverity,
  NotificationType,
} from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../lib/prisma';
import { signDeviceCommandPayload } from '../lib/mqtt';
import { emitAdminEvent } from '../lib/websocket';
import { authenticateDevice } from '../middleware/deviceAuth';
import { validateBody } from '../middleware/validate';
import { processDispenseFeedback } from '../services/dispenseService';
import { createNotification } from '../services/notificationService';
import { getAuthoritativeDevicePricePaise } from '../services/priceService';

const router = Router();
router.use(authenticateDevice);

const heartbeatSchema = z.object({
  wifiSsid: z.string().max(64).optional(),
  wifiRssi: z.number().int().optional(),
  firmwareVersion: z.string().max(32).optional(),
  uptimeSeconds: z.number().int().nonnegative().optional(),
  freeHeapBytes: z.number().int().nonnegative().optional(),
  motorHealthOk: z.boolean().optional(),
  irSensorOk: z.boolean().optional(),
  loadCellGrams: z.number().optional(),
  estimatedUnits: z.number().int().nonnegative().optional(),
  errorCode: z.string().max(64).optional(),
  status: z.nativeEnum(DeviceOperationalStatus).optional(),
});

router.post('/heartbeat', validateBody(heartbeatSchema), async (req, res) => {
  const dev = req.device!;
  const body = req.body as z.infer<typeof heartbeatSchema>;
  const existing = await prisma.device.findUniqueOrThrow({
    where: { id: dev.id },
    include: { product: true, inventory: true },
  });
  const wasOffline = !existing.isOnline;

  const now = new Date();
  const nextStatus =
    body.status ||
    (body.motorHealthOk === false || body.irSensorOk === false
      ? DeviceOperationalStatus.MAINTENANCE_REQUIRED
      : existing.status === DeviceOperationalStatus.OFFLINE
        ? DeviceOperationalStatus.IDLE
        : existing.status);

  await prisma.$transaction(async (tx) => {
    await tx.device.update({
      where: { id: dev.id },
      data: {
        isOnline: true,
        lastSeenAt: now,
        wifiSsid: body.wifiSsid ?? existing.wifiSsid,
        wifiRssi: body.wifiRssi ?? existing.wifiRssi,
        firmwareVersion: body.firmwareVersion ?? existing.firmwareVersion,
        status: nextStatus,
      },
    });

    await tx.deviceTelemetry.create({
      data: {
        deviceId: dev.id,
        wifiRssi: body.wifiRssi,
        uptimeSeconds: body.uptimeSeconds,
        freeHeapBytes: body.freeHeapBytes,
        motorHealthOk: body.motorHealthOk ?? true,
        irSensorOk: body.irSensorOk ?? true,
        loadCellGrams: body.loadCellGrams,
        estimatedUnits: body.estimatedUnits,
        errorCode: body.errorCode,
      },
    });

    if (typeof body.estimatedUnits === 'number') {
      await tx.inventory.updateMany({
        where: { deviceId: dev.id, sensorBasedStock: true },
        data: { currentStock: body.estimatedUnits },
      });
    }
  });

  if (wasOffline) {
    await createNotification({
      type: NotificationType.DEVICE_ONLINE,
      severity: NotificationSeverity.INFO,
      title: `Device Online: ${dev.deviceCode}`,
      message: `Dispenser ${dev.deviceCode} connection restored.`,
      deviceId: dev.id,
    });
  }

  emitAdminEvent('device:status', {
    deviceId: dev.id,
    deviceCode: dev.deviceCode,
    isOnline: true,
    status: nextStatus,
    wifiRssi: body.wifiRssi,
    lastSeenAt: now.toISOString(),
  });

  const { pricePaise, currency } = await getAuthoritativeDevicePricePaise(dev.id);
  const baseUrl = env.FRONTEND_URL.split(',')[0].trim().replace(/\/$/, '');
  const qrUrl = `${baseUrl}/pay/${encodeURIComponent(dev.deviceCode)}`;

  res.json({
    ok: true,
    serverTime: now.toISOString(),
    deviceCode: dev.deviceCode,
    qrUrl,
    productName: existing.product.name,
    pricePaise,
    priceInr: Number((pricePaise / 100).toFixed(2)),
    currency,
    isActive: existing.isActive,
    remainingStock: existing.inventory?.currentStock ?? null,
  });
});

/**
 * HTTPS fallback poll for pending authorized dispense commands (in case MQTT was missed).
 */
router.get('/commands/pending', async (req, res) => {
  const dev = req.device!;
  const now = new Date();

  const commands = await prisma.dispensingCommand.findMany({
    where: {
      deviceId: dev.id,
      status: { in: [DispenseCommandStatus.QUEUED, DispenseCommandStatus.DISPATCHED] },
      expiresAt: { gt: now },
    },
    orderBy: { createdAt: 'asc' },
    take: 5,
    include: {
      transaction: { select: { transactionRef: true, productNameSnapshot: true } },
    },
  });

  const signedCommands = commands.map((cmd) => {
    const expiresAtIso = cmd.expiresAt.toISOString();
    const signature = dev.hmacSecretEnc
      ? signDeviceCommandPayload({
          hmacSecret: dev.hmacSecretEnc,
          messageId: cmd.messageId,
          transactionId: cmd.transactionId,
          deviceCode: dev.deviceCode,
          expiresAtIso,
        })
      : '';

    return {
      messageId: cmd.messageId,
      transactionId: cmd.transactionId,
      transactionRef: cmd.transaction.transactionRef,
      deviceCode: dev.deviceCode,
      productName: cmd.transaction.productNameSnapshot,
      expiresAt: expiresAtIso,
      signature,
    };
  });

  res.json({ commands: signedCommands });
});

const feedbackSchema = z.object({
  messageId: z.string().min(1),
  transactionId: z.string().min(1),
  eventType: z.nativeEnum(DispenseEventType),
  irMovementDetected: z.boolean().optional(),
  irChuteDetected: z.boolean().optional(),
  limitSwitchHit: z.boolean().optional(),
  motorCurrentMa: z.number().int().optional(),
  estimatedUnits: z.number().int().nonnegative().optional(),
  detail: z.string().max(500).optional(),
});

router.post('/dispense-feedback', validateBody(feedbackSchema), async (req, res) => {
  const dev = req.device!;
  try {
    const updated = await processDispenseFeedback(dev.id, req.body as z.infer<typeof feedbackSchema>);
    res.json({ ok: true, commandStatus: updated.status });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to process dispense feedback',
    });
  }
});

export default router;
