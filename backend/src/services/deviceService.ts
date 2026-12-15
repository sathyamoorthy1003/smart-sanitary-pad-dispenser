import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import QRCode from 'qrcode';
import { DeviceOperationalStatus } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../lib/prisma';
import { writeAuditLog } from './auditService';

export async function generatePermanentDeviceEntryQrDataUrl(deviceCode: string): Promise<{
  entryUrl: string;
  qrDataUrl: string;
}> {
  const baseUrl = env.FRONTEND_URL.split(',')[0].trim().replace(/\/$/, '');
  const entryUrl = `${baseUrl}/pay/${encodeURIComponent(deviceCode)}`;
  const qrDataUrl = await QRCode.toDataURL(entryUrl, {
    width: 360,
    margin: 2,
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });
  return { entryUrl, qrDataUrl };
}

export async function registerDevice(params: {
  deviceCode: string;
  name: string;
  location: string;
  floorOrZone?: string;
  productId: string;
  initialPricePaise: number;
  initialStock?: number;
  capacity?: number;
  lowStockThreshold?: number;
  actorId?: string;
  actorEmail?: string;
  ipAddress?: string;
}) {
  const existing = await prisma.device.findUnique({ where: { deviceCode: params.deviceCode } });
  if (existing) {
    throw new Error(`Device code ${params.deviceCode} is already registered`);
  }

  if (params.initialPricePaise < 100) {
    throw new Error('Initial price must be at least 100 paise (₹1.00)');
  }

  const baseUrl = env.FRONTEND_URL.split(',')[0].trim().replace(/\/$/, '');
  const entryQrUrl = `${baseUrl}/pay/${encodeURIComponent(params.deviceCode)}`;

  // Generate unique ESP32 credentials (returned ONCE on registration)
  const clientKey = `esp32_${params.deviceCode.toLowerCase()}_${crypto.randomBytes(6).toString('hex')}`;
  const rawSecret = crypto.randomBytes(24).toString('hex');
  const secretHash = await bcrypt.hash(rawSecret, 10);
  const hmacSecret = crypto.randomBytes(32).toString('hex');

  const device = await prisma.$transaction(async (tx) => {
    const created = await tx.device.create({
      data: {
        deviceCode: params.deviceCode,
        name: params.name,
        location: params.location,
        floorOrZone: params.floorOrZone,
        productId: params.productId,
        entryQrUrl,
        isActive: true,
        isOnline: false,
        status: DeviceOperationalStatus.OFFLINE,
      },
      include: { product: true },
    });

    await tx.devicePrice.create({
      data: {
        deviceId: created.id,
        pricePaise: params.initialPricePaise,
        currency: 'INR',
        isCurrent: true,
        updatedById: params.actorId,
        reason: 'Initial device registration price',
      },
    });

    await tx.deviceCredential.create({
      data: {
        deviceId: created.id,
        clientKey,
        secretHash,
        hmacSecretEnc: hmacSecret,
      },
    });

    const initialStock = params.initialStock ?? 50;
    await tx.inventory.create({
      data: {
        deviceId: created.id,
        initialStock,
        currentStock: initialStock,
        capacity: params.capacity ?? Math.max(50, initialStock),
        lowStockThreshold: params.lowStockThreshold ?? 10,
      },
    });

    return created;
  });

  await writeAuditLog({
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: 'DEVICE_REGISTERED',
    entityType: 'Device',
    entityId: device.id,
    ipAddress: params.ipAddress,
    details: {
      deviceCode: device.deviceCode,
      location: device.location,
      initialPricePaise: params.initialPricePaise,
    },
  });

  return {
    device,
    credentials: {
      deviceCode: device.deviceCode,
      clientKey,
      deviceSecret: rawSecret,
      hmacSecret,
    },
  };
}

export async function rotateDeviceCredentials(params: {
  deviceId: string;
  reason?: string;
  actorId?: string;
  actorEmail?: string;
  ipAddress?: string;
}) {
  const device = await prisma.device.findUnique({ where: { id: params.deviceId } });
  if (!device) {
    throw new Error('Device not found');
  }

  const clientKey = `esp32_${device.deviceCode.toLowerCase()}_${crypto.randomBytes(6).toString('hex')}`;
  const rawSecret = crypto.randomBytes(24).toString('hex');
  const secretHash = await bcrypt.hash(rawSecret, 10);
  const hmacSecret = crypto.randomBytes(32).toString('hex');

  await prisma.$transaction(async (tx) => {
    await tx.deviceCredential.updateMany({
      where: { deviceId: device.id, isRevoked: false },
      data: {
        isRevoked: true,
        revokedAt: new Date(),
        revokedReason: params.reason || 'Credential rotated by administrator',
      },
    });

    await tx.deviceCredential.create({
      data: {
        deviceId: device.id,
        clientKey,
        secretHash,
        hmacSecretEnc: hmacSecret,
      },
    });
  });

  await writeAuditLog({
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: 'DEVICE_CREDENTIALS_ROTATED',
    entityType: 'Device',
    entityId: device.id,
    ipAddress: params.ipAddress,
    details: { deviceCode: device.deviceCode, reason: params.reason },
  });

  return {
    deviceCode: device.deviceCode,
    clientKey,
    deviceSecret: rawSecret,
    hmacSecret,
  };
}

export async function revokeDeviceCredentials(params: {
  deviceId: string;
  reason: string;
  actorId?: string;
  actorEmail?: string;
  ipAddress?: string;
}) {
  const device = await prisma.device.findUnique({ where: { id: params.deviceId } });
  if (!device) {
    throw new Error('Device not found');
  }

  await prisma.deviceCredential.updateMany({
    where: { deviceId: device.id, isRevoked: false },
    data: {
      isRevoked: true,
      revokedAt: new Date(),
      revokedReason: params.reason,
    },
  });

  await writeAuditLog({
    actorId: params.actorId,
    actorEmail: params.actorEmail,
    action: 'DEVICE_CREDENTIALS_REVOKED',
    entityType: 'Device',
    entityId: device.id,
    ipAddress: params.ipAddress,
    details: { deviceCode: device.deviceCode, reason: params.reason },
  });
}

export async function listDevicesWithStats(scopedDeviceIds: string[] | null) {
  const devices = await prisma.device.findMany({
    where: scopedDeviceIds ? { id: { in: scopedDeviceIds } } : undefined,
    orderBy: { deviceCode: 'asc' },
    include: {
      product: true,
      priceHistory: {
        where: { isCurrent: true },
        take: 1,
      },
      inventory: true,
      credentials: {
        where: { isRevoked: false },
        select: { id: true, clientKey: true, lastUsedAt: true, createdAt: true },
      },
      transactions: {
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: {
          id: true,
          transactionRef: true,
          amountPaise: true,
          status: true,
          createdAt: true,
        },
      },
    },
  });

  const paidStats = await prisma.paymentTransaction.groupBy({
    by: ['deviceId'],
    where: { status: 'PAID' },
    _count: { id: true },
    _sum: { amountPaise: true },
  });
  const paidMap = new Map(paidStats.map((s) => [s.deviceId, s]));

  const dispenseStats = await prisma.dispensingCommand.groupBy({
    by: ['deviceId', 'status'],
    _count: { id: true },
  });

  const dispenseByDevice = new Map<string, { dispensed: number; failed: number }>();
  for (const row of dispenseStats) {
    const cur = dispenseByDevice.get(row.deviceId) ?? { dispensed: 0, failed: 0 };
    if (
      row.status === 'DISPENSED_CONFIRMED' ||
      row.status === 'DISPENSED_COLLECTION_NOT_CONFIRMED'
    ) {
      cur.dispensed += row._count.id;
    } else if (row.status === 'FAILED' || row.status === 'EXPIRED') {
      cur.failed += row._count.id;
    }
    dispenseByDevice.set(row.deviceId, cur);
  }

  return devices.map((d) => {
    const pStat = paidMap.get(d.id);
    const dStat = dispenseByDevice.get(d.id) ?? { dispensed: 0, failed: 0 };
    const currentPricePaise = d.priceHistory[0]?.pricePaise ?? d.product.defaultPricePaise;
    return {
      ...d,
      currentPricePaise,
      totalSuccessfulPayments: pStat?._count.id ?? 0,
      totalRevenuePaise: pStat?._sum.amountPaise ?? 0,
      totalProductsDispensed: dStat.dispensed,
      failedDispensingCount: dStat.failed,
      lastTransaction: d.transactions[0] ?? null,
    };
  });
}
