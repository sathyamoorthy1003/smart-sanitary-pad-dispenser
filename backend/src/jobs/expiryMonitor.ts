import {
  DeviceOperationalStatus,
  DispenseCommandStatus,
  NotificationSeverity,
  NotificationType,
  PaymentStatus,
  QrSessionStatus,
} from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { emitAdminEvent, emitCustomerEvent } from '../lib/websocket';
import { createNotification } from '../services/notificationService';

export async function runMaintenanceSweep() {
  const now = new Date();

  // 1. Expire unpaid QR sessions & transactions past expiresAt
  const expiredSessions = await prisma.qrPaymentSession.findMany({
    where: {
      status: QrSessionStatus.ACTIVE,
      expiresAt: { lt: now },
    },
    include: { transaction: true, device: true },
  });

  for (const session of expiredSessions) {
    await prisma.$transaction(async (tx) => {
      await tx.qrPaymentSession.update({
        where: { id: session.id },
        data: { status: QrSessionStatus.EXPIRED },
      });
      if (
        session.transaction &&
        (session.transaction.status === PaymentStatus.CREATED ||
          session.transaction.status === PaymentStatus.PAYMENT_PENDING)
      ) {
        await tx.paymentTransaction.update({
          where: { id: session.transaction.id },
          data: {
            status: PaymentStatus.EXPIRED,
            failureReason: 'Payment session expired without completion',
          },
        });
      }
      if (session.device.status === DeviceOperationalStatus.PAYMENT_PENDING) {
        await tx.device.update({
          where: { id: session.deviceId },
          data: { status: session.device.isOnline ? DeviceOperationalStatus.IDLE : DeviceOperationalStatus.OFFLINE },
        });
      }
    });

    emitCustomerEvent(`session:${session.id}`, 'session:expired', {
      sessionId: session.id,
      status: QrSessionStatus.EXPIRED,
    });
  }

  // 2. Expire timed-out DispensingCommands & flag for reconciliation
  const expiredCommands = await prisma.dispensingCommand.findMany({
    where: {
      status: { in: [DispenseCommandStatus.QUEUED, DispenseCommandStatus.DISPATCHED] },
      expiresAt: { lt: now },
    },
    include: { device: true, transaction: true },
  });

  for (const cmd of expiredCommands) {
    await prisma.$transaction(async (tx) => {
      await tx.dispensingCommand.update({
        where: { id: cmd.id },
        data: {
          status: DispenseCommandStatus.EXPIRED,
          failureReason: 'Dispensing command expired before device execution',
        },
      });
      await tx.paymentTransaction.update({
        where: { id: cmd.transactionId },
        data: {
          reconciliationNeeded: true,
          failureReason: 'Device did not respond within dispensing TTL',
        },
      });
    });

    await createNotification({
      type: NotificationType.RECONCILIATION_REQUIRED,
      severity: NotificationSeverity.CRITICAL,
      title: `Dispense Timeout: ${cmd.device.deviceCode}`,
      message: `Command ${cmd.messageId} expired without ESP32 response for ${cmd.transaction.transactionRef}.`,
      deviceId: cmd.deviceId,
    });
  }

  // 3. Mark devices offline if heartbeat exceeded threshold
  const offlineCutoff = new Date(now.getTime() - env.DEVICE_OFFLINE_THRESHOLD_SECONDS * 1000);
  const silentDevices = await prisma.device.findMany({
    where: {
      isOnline: true,
      lastSeenAt: { lt: offlineCutoff },
    },
  });

  for (const dev of silentDevices) {
    await prisma.device.update({
      where: { id: dev.id },
      data: {
        isOnline: false,
        status: DeviceOperationalStatus.OFFLINE,
      },
    });

    emitAdminEvent('device:status', {
      deviceId: dev.id,
      deviceCode: dev.deviceCode,
      isOnline: false,
      status: DeviceOperationalStatus.OFFLINE,
    });

    await createNotification({
      type: NotificationType.DEVICE_OFFLINE,
      severity: NotificationSeverity.WARNING,
      title: `Device Offline: ${dev.deviceCode}`,
      message: `Dispenser ${dev.deviceCode} (${dev.location}) stopped sending heartbeats.`,
      deviceId: dev.id,
    });
  }
}

export function startExpiryMonitor(): NodeJS.Timeout {
  const timer = setInterval(() => {
    runMaintenanceSweep().catch((err) => {
      logger.error('Maintenance sweep failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    });
  }, 15000);
  return timer;
}
