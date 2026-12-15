import { NotificationSeverity, NotificationType } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { createNotification } from './notificationService';
import { writeAuditLog } from './auditService';

export async function decrementInventoryAfterDispense(params: {
  deviceId: string;
  deviceCode: string;
  sensorEstimatedUnits?: number;
}) {
  const inventory = await prisma.inventory.findUnique({ where: { deviceId: params.deviceId } });
  if (!inventory) return null;

  const nextStock =
    typeof params.sensorEstimatedUnits === 'number' && params.sensorEstimatedUnits >= 0
      ? params.sensorEstimatedUnits
      : Math.max(0, inventory.currentStock - 1);

  const updated = await prisma.inventory.update({
    where: { deviceId: params.deviceId },
    data: {
      currentStock: nextStock,
      totalDispensed: { increment: 1 },
    },
  });

  if (updated.currentStock === 0) {
    await createNotification({
      type: NotificationType.OUT_OF_STOCK,
      severity: NotificationSeverity.CRITICAL,
      title: `Out of Stock: ${params.deviceCode}`,
      message: `Dispenser ${params.deviceCode} has 0 remaining units and needs immediate refilling.`,
      deviceId: params.deviceId,
      metadata: { currentStock: 0 },
    });
  } else if (updated.currentStock <= updated.lowStockThreshold) {
    await createNotification({
      type: NotificationType.LOW_INVENTORY,
      severity: NotificationSeverity.WARNING,
      title: `Low Stock Alert: ${params.deviceCode}`,
      message: `Dispenser ${params.deviceCode} has only ${updated.currentStock} units remaining (threshold: ${updated.lowStockThreshold}).`,
      deviceId: params.deviceId,
      metadata: { currentStock: updated.currentStock, threshold: updated.lowStockThreshold },
    });
  }

  return updated;
}

export async function refillDeviceInventory(params: {
  deviceId: string;
  addedUnits: number;
  notes?: string;
  actorId?: string;
  actorEmail?: string;
  ipAddress?: string;
}) {
  const inventory = await prisma.inventory.findUnique({
    where: { deviceId: params.deviceId },
    include: { device: true },
  });
  if (!inventory) {
    throw new Error('Inventory record not found for device');
  }

  const previousStock = inventory.currentStock;
  const newStock = Math.min(inventory.capacity, previousStock + params.addedUnits);

  const updated = await prisma.$transaction(async (tx) => {
    const inv = await tx.inventory.update({
      where: { id: inventory.id },
      data: {
        currentStock: newStock,
        lastRefilledAt: new Date(),
      },
    });

    await tx.inventoryRefillLog.create({
      data: {
        inventoryId: inventory.id,
        addedUnits: params.addedUnits,
        previousStock,
        newStock,
        notes: params.notes,
        refilledById: params.actorId,
      },
    });

    return inv;
  });

  await writeAuditLog({
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: 'INVENTORY_REFILLED',
    entityType: 'Inventory',
    entityId: inventory.id,
    ipAddress: params.ipAddress,
    details: {
      deviceCode: inventory.device.deviceCode,
      previousStock,
      addedUnits: params.addedUnits,
      newStock,
    },
  });

  return updated;
}
