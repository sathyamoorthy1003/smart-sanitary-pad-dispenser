import { prisma } from '../lib/prisma';
import { emitAdminEvent } from '../lib/websocket';
import { writeAuditLog } from './auditService';

export async function getAuthoritativeDevicePricePaise(deviceId: string): Promise<{
  pricePaise: number;
  currency: string;
}> {
  const current = await prisma.devicePrice.findFirst({
    where: { deviceId, isCurrent: true },
    orderBy: { effectiveFrom: 'desc' },
  });

  if (current) {
    return { pricePaise: current.pricePaise, currency: current.currency };
  }

  const device = await prisma.device.findUniqueOrThrow({
    where: { id: deviceId },
    include: { product: true },
  });

  return { pricePaise: device.product.defaultPricePaise, currency: 'INR' };
}

/**
 * Updates the current price for a device.
 * Existing PaymentTransaction and QrPaymentSession records retain their snapshot amountPaise.
 */
export async function updateDevicePrice(params: {
  deviceId: string;
  newPricePaise: number;
  reason?: string;
  actorId?: string;
  actorEmail?: string;
  ipAddress?: string;
}) {
  if (!Number.isInteger(params.newPricePaise) || params.newPricePaise < 100) {
    throw new Error('Price must be an integer >= 100 paise (₹1.00)');
  }

  const device = await prisma.device.findUnique({ where: { id: params.deviceId } });
  if (!device) {
    throw new Error('Device not found');
  }

  const previous = await prisma.devicePrice.findFirst({
    where: { deviceId: params.deviceId, isCurrent: true },
  });

  const now = new Date();
  const created = await prisma.$transaction(async (tx) => {
    await tx.devicePrice.updateMany({
      where: { deviceId: params.deviceId, isCurrent: true },
      data: { isCurrent: false, effectiveTo: now },
    });

    return tx.devicePrice.create({
      data: {
        deviceId: params.deviceId,
        pricePaise: params.newPricePaise,
        currency: 'INR',
        effectiveFrom: now,
        isCurrent: true,
        updatedById: params.actorId,
        reason: params.reason || 'Administrator price update',
      },
    });
  });

  await writeAuditLog({
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: 'DEVICE_PRICE_UPDATED',
    entityType: 'DevicePrice',
    entityId: created.id,
    ipAddress: params.ipAddress,
    details: {
      deviceCode: device.deviceCode,
      previousPricePaise: previous?.pricePaise ?? null,
      newPricePaise: params.newPricePaise,
      reason: params.reason,
    },
  });

  emitAdminEvent('device:price_updated', {
    deviceId: device.id,
    deviceCode: device.deviceCode,
    pricePaise: params.newPricePaise,
  });

  return created;
}
