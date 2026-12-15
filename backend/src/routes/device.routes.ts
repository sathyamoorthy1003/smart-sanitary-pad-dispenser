import { Router } from 'express';
import { z } from 'zod';
import { DeviceOperationalStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { authenticateAdmin, getScopedDeviceIds, requirePermission } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import {
  generatePermanentDeviceEntryQrDataUrl,
  listDevicesWithStats,
  registerDevice,
  revokeDeviceCredentials,
  rotateDeviceCredentials,
} from '../services/deviceService';
import { updateDevicePrice } from '../services/priceService';
import { refillDeviceInventory } from '../services/inventoryService';
import { writeAuditLog } from '../services/auditService';

const router = Router();
router.use(authenticateAdmin);

// Products
router.get('/products', requirePermission('devices:read'), async (_req, res) => {
  const products = await prisma.product.findMany({ orderBy: { createdAt: 'asc' } });
  res.json({ products });
});

const productSchema = z.object({
  sku: z.string().min(2).max(40),
  name: z.string().min(2).max(120),
  description: z.string().max(300).optional(),
  unitLabel: z.string().min(1).max(30).default('1 Pad'),
  defaultPricePaise: z.number().int().min(100),
});

router.post(
  '/products',
  requirePermission('prices:write'),
  validateBody(productSchema),
  async (req, res) => {
    try {
      const product = await prisma.product.create({ data: req.body });
      res.status(201).json({ product });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create product' });
    }
  }
);

// Devices
router.get('/devices', requirePermission('devices:read'), async (req, res) => {
  const scoped = await getScopedDeviceIds(req.user!);
  const devices = await listDevicesWithStats(scoped);
  res.json({ devices });
});

const createDeviceSchema = z.object({
  deviceCode: z.string().regex(/^[A-Z0-9_-]{3,24}$/, 'Use uppercase alphanumeric code e.g. SPD001'),
  name: z.string().min(2).max(100),
  location: z.string().min(2).max(200),
  floorOrZone: z.string().max(100).optional(),
  productId: z.string().min(1),
  initialPricePaise: z.number().int().min(100),
  initialStock: z.number().int().min(0).max(500).optional(),
  capacity: z.number().int().min(1).max(500).optional(),
  lowStockThreshold: z.number().int().min(0).max(200).optional(),
});

router.post(
  '/devices',
  requirePermission('devices:write'),
  validateBody(createDeviceSchema),
  async (req, res) => {
    try {
      const result = await registerDevice({
        ...req.body,
        actorId: req.user!.id,
        actorEmail: req.user!.email,
        ipAddress: req.ip,
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Device registration failed' });
    }
  }
);

const updateDeviceSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  location: z.string().min(2).max(200).optional(),
  floorOrZone: z.string().max(100).optional().nullable(),
  productId: z.string().min(1).optional(),
  isActive: z.boolean().optional(),
  status: z.nativeEnum(DeviceOperationalStatus).optional(),
});

router.patch(
  '/devices/:id',
  requirePermission('devices:write'),
  validateBody(updateDeviceSchema),
  async (req, res) => {
    try {
      const updated = await prisma.device.update({
        where: { id: req.params.id },
        data: req.body,
        include: { product: true },
      });
      await writeAuditLog({
        actorId: req.user!.id,
        actorEmail: req.user!.email,
        action: 'DEVICE_UPDATED',
        entityType: 'Device',
        entityId: updated.id,
        ipAddress: req.ip,
        details: req.body,
      });
      res.json({ device: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Device update failed' });
    }
  }
);

router.delete('/devices/:id', requirePermission('devices:write'), async (req, res) => {
  try {
    const retired = await prisma.device.update({
      where: { id: req.params.id },
      data: {
        isActive: false,
        isOnline: false,
        status: DeviceOperationalStatus.RETIRED,
      },
    });
    await writeAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'DEVICE_RETIRED',
      entityType: 'Device',
      entityId: retired.id,
      ipAddress: req.ip,
      details: { deviceCode: retired.deviceCode },
    });
    res.json({ device: retired });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to retire device' });
  }
});

// Permanent Entry QR Code & Dynamic QR Sessions
router.get('/devices/:id/qr', requirePermission('devices:read'), async (req, res) => {
  const device = await prisma.device.findUnique({ where: { id: req.params.id } });
  if (!device) {
    res.status(404).json({ error: 'Device not found' });
    return;
  }
  const qr = await generatePermanentDeviceEntryQrDataUrl(device.deviceCode);
  res.json({
    deviceId: device.id,
    deviceCode: device.deviceCode,
    location: device.location,
    ...qr,
  });
});

router.get('/qr-sessions', requirePermission('devices:read'), async (req, res) => {
  const scoped = await getScopedDeviceIds(req.user!);
  const sessions = await prisma.qrPaymentSession.findMany({
    where: scoped ? { deviceId: { in: scoped } } : undefined,
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: {
      device: { select: { deviceCode: true, location: true } },
      transaction: { select: { transactionRef: true, status: true, razorpayPaymentId: true } },
    },
  });
  res.json({ sessions });
});

// Credentials Management
router.post('/devices/:id/credentials/rotate', requirePermission('credentials:manage'), async (req, res) => {
  try {
    const creds = await rotateDeviceCredentials({
      deviceId: req.params.id,
      reason: req.body?.reason,
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      ipAddress: req.ip,
    });
    res.json({ credentials: creds });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Rotation failed' });
  }
});

router.post('/devices/:id/credentials/revoke', requirePermission('credentials:manage'), async (req, res) => {
  try {
    await revokeDeviceCredentials({
      deviceId: req.params.id,
      reason: req.body?.reason || 'Revoked by administrator',
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Revocation failed' });
  }
});

// Price Management
const priceUpdateSchema = z.object({
  pricePaise: z.number().int().min(100),
  reason: z.string().max(200).optional(),
});

router.put(
  '/devices/:id/price',
  requirePermission('prices:write'),
  validateBody(priceUpdateSchema),
  async (req, res) => {
    try {
      const body = req.body as z.infer<typeof priceUpdateSchema>;
      const updated = await updateDevicePrice({
        deviceId: req.params.id,
        newPricePaise: body.pricePaise,
        reason: body.reason,
        actorId: req.user!.id,
        actorEmail: req.user!.email,
        ipAddress: req.ip,
      });
      res.json({ price: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Price update failed' });
    }
  }
);

router.get('/devices/:id/price-history', requirePermission('prices:read'), async (req, res) => {
  const history = await prisma.devicePrice.findMany({
    where: { deviceId: req.params.id },
    orderBy: { effectiveFrom: 'desc' },
    include: { updatedBy: { select: { fullName: true, email: true } } },
  });
  res.json({ history });
});

// Inventory Management
router.get('/inventory', requirePermission('inventory:read'), async (req, res) => {
  const scoped = await getScopedDeviceIds(req.user!);
  const inventories = await prisma.inventory.findMany({
    where: scoped ? { deviceId: { in: scoped } } : undefined,
    include: {
      device: { select: { deviceCode: true, name: true, location: true, isOnline: true } },
      refillLogs: {
        orderBy: { createdAt: 'desc' },
        take: 5,
        include: { refilledBy: { select: { fullName: true } } },
      },
    },
    orderBy: { device: { deviceCode: 'asc' } },
  });
  res.json({ inventories });
});

const refillSchema = z.object({
  addedUnits: z.number().int().min(1).max(500),
  notes: z.string().max(200).optional(),
});

router.post(
  '/devices/:id/refill',
  requirePermission('inventory:write'),
  validateBody(refillSchema),
  async (req, res) => {
    try {
      const body = req.body as z.infer<typeof refillSchema>;
      const inventory = await refillDeviceInventory({
        deviceId: req.params.id,
        addedUnits: body.addedUnits,
        notes: body.notes,
        actorId: req.user!.id,
        actorEmail: req.user!.email,
        ipAddress: req.ip,
      });
      res.json({ inventory });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Refill failed' });
    }
  }
);

export default router;
