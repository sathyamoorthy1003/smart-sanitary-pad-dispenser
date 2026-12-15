import crypto from 'crypto';
import {
  DeviceOperationalStatus,
  DispenseCommandStatus,
  DispenseEventType,
  NotificationSeverity,
  NotificationType,
  PaymentStatus,
} from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../lib/prisma';
import { publishMqttCommand, signDeviceCommandPayload } from '../lib/mqtt';
import { emitAdminEvent, emitCustomerEvent } from '../lib/websocket';
import { createNotification } from './notificationService';
import { decrementInventoryAfterDispense } from './inventoryService';
import { writeAuditLog } from './auditService';

function notifyTransactionRooms(
  txn: { qrSessionId: string | null; razorpayOrderId: string },
  event: string,
  payload: unknown
) {
  if (txn.qrSessionId) {
    emitCustomerEvent(`session:${txn.qrSessionId}`, event, payload);
  }
  emitCustomerEvent(`order:${txn.razorpayOrderId}`, event, payload);
}

/**
 * Idempotently authorizes a verified PAID transaction to dispense exactly one product.
 * Safe against concurrent webhook + frontend callback calls due to @unique transactionId constraint.
 */
export async function authorizeDispenseForPaidTransaction(transactionId: string) {
  const txn = await prisma.paymentTransaction.findUnique({
    where: { id: transactionId },
    include: {
      device: {
        include: {
          credentials: {
            where: { isRevoked: false },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      },
      dispensingCommand: true,
    },
  });

  if (!txn) {
    throw new Error('Transaction not found');
  }

  if (txn.status !== PaymentStatus.PAID) {
    throw new Error(`Cannot authorize dispense for transaction in status ${txn.status}`);
  }

  // Idempotency: if already created, never issue a second command
  if (txn.dispensingCommand) {
    return txn.dispensingCommand;
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + env.DISPENSE_COMMAND_TTL_SECONDS * 1000);
  const messageId = `CMD-${crypto.randomUUID()}`;

  // Check device availability: do NOT queue indefinitely if offline
  const thresholdCutoff = new Date(now.getTime() - env.DEVICE_OFFLINE_THRESHOLD_SECONDS * 1000);
  const deviceOnline =
    txn.device.isActive &&
    txn.device.isOnline &&
    (!txn.device.lastSeenAt || txn.device.lastSeenAt >= thresholdCutoff);

  if (!deviceOnline) {
    const cancelled = await prisma.$transaction(async (tx) => {
      const cmd = await tx.dispensingCommand.create({
        data: {
          messageId,
          transactionId: txn.id,
          deviceId: txn.deviceId,
          status: DispenseCommandStatus.CANCELLED,
          failureReason: 'Device offline at payment verification; dispensing cancelled safely.',
          expiresAt: now,
        },
      });

      await tx.paymentTransaction.update({
        where: { id: txn.id },
        data: {
          reconciliationNeeded: true,
          failureReason: 'Device offline when payment verified',
        },
      });

      return cmd;
    });

    await createNotification({
      type: NotificationType.RECONCILIATION_REQUIRED,
      severity: NotificationSeverity.CRITICAL,
      title: `Offline Dispenser Payment: ${txn.device.deviceCode}`,
      message: `Payment ${txn.transactionRef} (₹${(txn.amountPaise / 100).toFixed(2)}) succeeded while ${txn.device.deviceCode} was offline. Refund or reconciliation required.`,
      deviceId: txn.deviceId,
      metadata: { transactionId: txn.id, transactionRef: txn.transactionRef },
    });

    const payload = {
      transactionId: txn.id,
      transactionRef: txn.transactionRef,
      paymentStatus: txn.status,
      dispenseStatus: cancelled.status,
      message: 'Machine is currently offline. Your payment is recorded for automatic reconciliation/refund.',
    };
    emitAdminEvent('dispense:updated', payload);
    notifyTransactionRooms(txn, 'dispense:updated', payload);
    return cancelled;
  }

  // Device is online: create idempotent command & dispatch via MQTT (plus HTTPS poll fallback)
  const hmacSecret = txn.device.credentials[0]?.hmacSecretEnc || '';
  const expiresAtIso = expiresAt.toISOString();
  const signature = hmacSecret
    ? signDeviceCommandPayload({
        hmacSecret,
        messageId,
        transactionId: txn.id,
        deviceCode: txn.device.deviceCode,
        expiresAtIso,
      })
    : '';

  const mqttSent = publishMqttCommand(txn.device.deviceCode, {
    messageId,
    transactionId: txn.id,
    transactionRef: txn.transactionRef,
    deviceCode: txn.device.deviceCode,
    productName: txn.productNameSnapshot,
    issuedAt: now.toISOString(),
    expiresAt: expiresAtIso,
    signature,
  });

  const command = await prisma.$transaction(async (tx) => {
    const created = await tx.dispensingCommand.create({
      data: {
        messageId,
        transactionId: txn.id,
        deviceId: txn.deviceId,
        status: mqttSent ? DispenseCommandStatus.DISPATCHED : DispenseCommandStatus.QUEUED,
        transport: mqttSent ? 'MQTT' : 'HTTPS_POLL',
        dispatchedAt: mqttSent ? now : null,
        expiresAt,
      },
    });

    await tx.dispensingEvent.create({
      data: {
        commandId: created.id,
        transactionId: txn.id,
        deviceId: txn.deviceId,
        eventType: DispenseEventType.COMMAND_DISPATCHED,
        detail: mqttSent
          ? 'Dispensing authorization sent via MQTT'
          : 'Dispensing authorization queued for ESP32 HTTPS poll',
      },
    });

    await tx.device.update({
      where: { id: txn.deviceId },
      data: { status: DeviceOperationalStatus.DISPENSING },
    });

    return created;
  });

  const eventPayload = {
    transactionId: txn.id,
    transactionRef: txn.transactionRef,
    deviceId: txn.deviceId,
    deviceCode: txn.device.deviceCode,
    commandId: command.id,
    messageId: command.messageId,
    dispenseStatus: command.status,
    message: 'Payment verified! Authorizing dispenser...',
  };

  emitAdminEvent('dispense:updated', eventPayload);
  emitAdminEvent('device:status', {
    deviceId: txn.deviceId,
    deviceCode: txn.device.deviceCode,
    status: DeviceOperationalStatus.DISPENSING,
  });
  notifyTransactionRooms(txn, 'dispense:updated', eventPayload);

  return command;
}

export interface DispenseFeedbackInput {
  messageId: string;
  transactionId: string;
  eventType: DispenseEventType;
  irMovementDetected?: boolean;
  irChuteDetected?: boolean;
  limitSwitchHit?: boolean;
  motorCurrentMa?: number;
  estimatedUnits?: number;
  detail?: string;
}

/**
 * Processes real hardware feedback from ESP32 (MQTT or HTTPS).
 * Enforces sensor-verified delivery vs collection-not-confirmed vs failure.
 */
export async function processDispenseFeedback(deviceId: string, input: DispenseFeedbackInput) {
  const command = await prisma.dispensingCommand.findFirst({
    where: {
      messageId: input.messageId,
      transactionId: input.transactionId,
      deviceId,
    },
    include: {
      transaction: true,
      device: true,
    },
  });

  if (!command) {
    throw new Error('Matching dispensing command not found for device');
  }

  // Prevent late mutation of already finalized commands unless updating collection confirmation
  const isTerminal =
    command.status === DispenseCommandStatus.DISPENSED_CONFIRMED ||
    command.status === DispenseCommandStatus.FAILED ||
    command.status === DispenseCommandStatus.EXPIRED ||
    command.status === DispenseCommandStatus.CANCELLED;

  if (isTerminal) {
    return command;
  }

  const now = new Date();
  let nextCmdStatus: DispenseCommandStatus = command.status;
  let nextDeviceStatus: DeviceOperationalStatus = command.device.status;
  let sensorConfirmed = command.sensorConfirmed;
  let collectionConfirmed = command.collectionConfirmed;
  let failureReason = command.failureReason;
  let reconciliationNeeded = false;

  switch (input.eventType) {
    case DispenseEventType.COMMAND_ACKNOWLEDGED:
      nextCmdStatus = DispenseCommandStatus.ACKNOWLEDGED;
      break;
    case DispenseEventType.DISPENSING_STARTED:
      nextCmdStatus = DispenseCommandStatus.DISPENSING_STARTED;
      nextDeviceStatus = DeviceOperationalStatus.DISPENSING;
      break;
    case DispenseEventType.PRODUCT_DETECTED_AT_CHUTE:
    case DispenseEventType.DISPENSING_COMPLETED:
      if (input.irMovementDetected || input.irChuteDetected) {
        sensorConfirmed = true;
        if (input.irChuteDetected) {
          collectionConfirmed = true;
          nextCmdStatus = DispenseCommandStatus.DISPENSED_CONFIRMED;
          nextDeviceStatus = DeviceOperationalStatus.DISPENSED;
        } else {
          // Product moved off motor spiral, but chute collection sensor could not confirm pickup
          collectionConfirmed = false;
          nextCmdStatus = DispenseCommandStatus.DISPENSED_COLLECTION_NOT_CONFIRMED;
          nextDeviceStatus = DeviceOperationalStatus.DISPENSED;
        }
      } else {
        // Motor activation alone must NOT be considered successful delivery
        sensorConfirmed = false;
        nextCmdStatus = DispenseCommandStatus.FAILED;
        nextDeviceStatus = DeviceOperationalStatus.DISPENSING_FAILED;
        failureReason = input.detail || 'Motor activated but no product movement detected by IR sensor';
        reconciliationNeeded = true;
      }
      break;
    case DispenseEventType.COLLECTION_NOT_CONFIRMED:
      sensorConfirmed = Boolean(input.irMovementDetected);
      collectionConfirmed = false;
      nextCmdStatus = DispenseCommandStatus.DISPENSED_COLLECTION_NOT_CONFIRMED;
      nextDeviceStatus = DeviceOperationalStatus.DISPENSED;
      break;
    case DispenseEventType.DISPENSING_FAILED:
    case DispenseEventType.MOTOR_ERROR:
    case DispenseEventType.SENSOR_ERROR:
      nextCmdStatus = DispenseCommandStatus.FAILED;
      nextDeviceStatus =
        input.eventType === DispenseEventType.DISPENSING_FAILED
          ? DeviceOperationalStatus.DISPENSING_FAILED
          : DeviceOperationalStatus.MAINTENANCE_REQUIRED;
      failureReason = input.detail || `Hardware reported ${input.eventType}`;
      reconciliationNeeded = true;
      break;
    default:
      break;
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.dispensingEvent.create({
      data: {
        commandId: command.id,
        transactionId: command.transactionId,
        deviceId,
        eventType: input.eventType,
        irMovementDetected: input.irMovementDetected,
        irChuteDetected: input.irChuteDetected,
        limitSwitchHit: input.limitSwitchHit,
        motorCurrentMa: input.motorCurrentMa,
        detail: input.detail,
      },
    });

    const cmd = await tx.dispensingCommand.update({
      where: { id: command.id },
      data: {
        status: nextCmdStatus,
        sensorConfirmed,
        collectionConfirmed,
        failureReason,
        acknowledgedAt:
          input.eventType === DispenseEventType.COMMAND_ACKNOWLEDGED
            ? now
            : command.acknowledgedAt,
        completedAt:
          nextCmdStatus === DispenseCommandStatus.DISPENSED_CONFIRMED ||
          nextCmdStatus === DispenseCommandStatus.DISPENSED_COLLECTION_NOT_CONFIRMED ||
          nextCmdStatus === DispenseCommandStatus.FAILED
            ? now
            : command.completedAt,
      },
    });

    await tx.device.update({
      where: { id: deviceId },
      data: {
        status: nextDeviceStatus,
        isOnline: true,
        lastSeenAt: now,
      },
    });

    if (reconciliationNeeded) {
      await tx.paymentTransaction.update({
        where: { id: command.transactionId },
        data: {
          reconciliationNeeded: true,
          failureReason,
        },
      });
    }

    return cmd;
  });

  if (
    nextCmdStatus === DispenseCommandStatus.DISPENSED_CONFIRMED ||
    nextCmdStatus === DispenseCommandStatus.DISPENSED_COLLECTION_NOT_CONFIRMED
  ) {
    await decrementInventoryAfterDispense({
      deviceId,
      deviceCode: command.device.deviceCode,
      sensorEstimatedUnits: input.estimatedUnits,
    });

    await createNotification({
      type:
        nextCmdStatus === DispenseCommandStatus.DISPENSED_CONFIRMED
          ? NotificationType.DISPENSING_COMPLETED
          : NotificationType.DISPENSING_UNCONFIRMED,
      severity:
        nextCmdStatus === DispenseCommandStatus.DISPENSED_CONFIRMED
          ? NotificationSeverity.SUCCESS
          : NotificationSeverity.WARNING,
      title:
        nextCmdStatus === DispenseCommandStatus.DISPENSED_CONFIRMED
          ? `Dispensed: ${command.device.deviceCode}`
          : `Dispensed (Collection Not Confirmed): ${command.device.deviceCode}`,
      message:
        nextCmdStatus === DispenseCommandStatus.DISPENSED_CONFIRMED
          ? `Product dispensed and detected at chute for ${command.transaction.transactionRef}.`
          : `Product dispensed for ${command.transaction.transactionRef} – Collection Not Confirmed by chute sensor.`,
      deviceId,
      metadata: { transactionId: command.transactionId, status: nextCmdStatus },
    });
  } else if (nextCmdStatus === DispenseCommandStatus.FAILED) {
    await createNotification({
      type: NotificationType.DISPENSING_FAILED,
      severity: NotificationSeverity.CRITICAL,
      title: `Dispensing Failed: ${command.device.deviceCode}`,
      message: `${failureReason} (Ref: ${command.transaction.transactionRef}). Reconciliation/refund required.`,
      deviceId,
      metadata: { transactionId: command.transactionId, eventType: input.eventType },
    });
  }

  await writeAuditLog({
    action: `DISPENSE_${nextCmdStatus}`,
    entityType: 'DispensingCommand',
    entityId: updated.id,
    details: {
      deviceCode: command.device.deviceCode,
      transactionRef: command.transaction.transactionRef,
      eventType: input.eventType,
      sensorConfirmed,
      collectionConfirmed,
    },
  });

  const uiMessage =
    nextCmdStatus === DispenseCommandStatus.DISPENSED_CONFIRMED
      ? 'Product Dispensed Successfully! Please collect your pad from the tray.'
      : nextCmdStatus === DispenseCommandStatus.DISPENSED_COLLECTION_NOT_CONFIRMED
        ? 'Product Dispensed – Collection Not Confirmed'
        : nextCmdStatus === DispenseCommandStatus.FAILED
          ? `Dispensing Failed: ${failureReason || 'Hardware fault'}. Support/refund has been flagged.`
          : 'Dispensing in progress...';

  const broadcast = {
    transactionId: command.transactionId,
    transactionRef: command.transaction.transactionRef,
    deviceId,
    deviceCode: command.device.deviceCode,
    commandId: updated.id,
    dispenseStatus: updated.status,
    sensorConfirmed,
    collectionConfirmed,
    failureReason,
    message: uiMessage,
  };

  emitAdminEvent('dispense:updated', broadcast);
  emitAdminEvent('device:status', {
    deviceId,
    deviceCode: command.device.deviceCode,
    status: nextDeviceStatus,
    isOnline: true,
    lastSeenAt: now.toISOString(),
  });
  notifyTransactionRooms(command.transaction, 'dispense:updated', broadcast);

  return updated;
}
