import { Router } from 'express';
import { z } from 'zod';
import { DispenseCommandStatus, PaymentStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { authenticateAdmin, getScopedDeviceIds, requirePermission } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { queryTransactions } from '../services/reportService';
import { initiateTransactionRefund } from '../services/paymentService';

const router = Router();
router.use(authenticateAdmin);

router.get('/transactions', requirePermission('transactions:read'), async (req, res) => {
  const scoped = await getScopedDeviceIds(req.user!);
  const result = await queryTransactions({
    scopedDeviceIds: scoped,
    datePreset: req.query.datePreset as string | undefined,
    startDate: req.query.startDate as string | undefined,
    endDate: req.query.endDate as string | undefined,
    deviceCode: req.query.deviceCode as string | undefined,
    paymentStatus: req.query.paymentStatus as PaymentStatus | undefined,
    dispenseStatus: req.query.dispenseStatus as DispenseCommandStatus | undefined,
    search: req.query.search as string | undefined,
    page: req.query.page ? Number(req.query.page) : 1,
    pageSize: req.query.pageSize ? Number(req.query.pageSize) : 25,
  });

  res.json(result);
});

router.get('/dispensing-events', requirePermission('dispensing:read'), async (req, res) => {
  const scoped = await getScopedDeviceIds(req.user!);
  const commands = await prisma.dispensingCommand.findMany({
    where: scoped ? { deviceId: { in: scoped } } : undefined,
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: {
      device: { select: { deviceCode: true, location: true } },
      transaction: {
        select: {
          transactionRef: true,
          razorpayPaymentId: true,
          amountPaise: true,
          productNameSnapshot: true,
          status: true,
        },
      },
      events: { orderBy: { reportedAt: 'asc' } },
    },
  });

  res.json({ commands });
});

const refundSchema = z.object({
  reason: z.string().min(3).max(240),
});

router.post(
  '/transactions/:id/refund',
  requirePermission('refunds:write'),
  validateBody(refundSchema),
  async (req, res) => {
    try {
      const body = req.body as z.infer<typeof refundSchema>;
      const refund = await initiateTransactionRefund({
        transactionId: req.params.id,
        reason: body.reason,
        actorId: req.user!.id,
        actorEmail: req.user!.email,
        ipAddress: req.ip,
      });
      res.status(201).json({ refund });
    } catch (err) {
      const statusCode = (err as { statusCode?: number }).statusCode ?? 400;
      res.status(statusCode).json({ error: err instanceof Error ? err.message : 'Refund failed' });
    }
  }
);

router.get('/refunds', requirePermission('transactions:read'), async (req, res) => {
  const scoped = await getScopedDeviceIds(req.user!);
  const refunds = await prisma.refundRecord.findMany({
    where: scoped ? { transaction: { deviceId: { in: scoped } } } : undefined,
    orderBy: { createdAt: 'desc' },
    include: {
      transaction: {
        select: {
          transactionRef: true,
          razorpayPaymentId: true,
          device: { select: { deviceCode: true, location: true } },
        },
      },
      initiatedBy: { select: { fullName: true, email: true } },
    },
  });
  res.json({ refunds });
});

export default router;
