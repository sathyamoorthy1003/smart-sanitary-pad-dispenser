import { Router } from 'express';
import { DispenseCommandStatus, PaymentStatus } from '@prisma/client';
import { authenticateAdmin, getScopedDeviceIds, requirePermission } from '../middleware/auth';
import { generateTransactionsCsv, generateTransactionsExcel } from '../services/reportService';

const router = Router();
router.use(authenticateAdmin);

function parseFilter(req: { query: Record<string, unknown> }, scoped: string[] | null) {
  return {
    scopedDeviceIds: scoped,
    datePreset: req.query.datePreset as string | undefined,
    startDate: req.query.startDate as string | undefined,
    endDate: req.query.endDate as string | undefined,
    deviceCode: req.query.deviceCode as string | undefined,
    paymentStatus: req.query.paymentStatus as PaymentStatus | undefined,
    dispenseStatus: req.query.dispenseStatus as DispenseCommandStatus | undefined,
    search: req.query.search as string | undefined,
  };
}

router.get('/transactions.csv', requirePermission('reports:export'), async (req, res) => {
  const scoped = await getScopedDeviceIds(req.user!);
  const csv = await generateTransactionsCsv(parseFilter(req, scoped));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="spd-transactions-${Date.now()}.csv"`);
  res.send(csv);
});

router.get('/transactions.xlsx', requirePermission('reports:export'), async (req, res) => {
  const scoped = await getScopedDeviceIds(req.user!);
  const xlsx = await generateTransactionsExcel(parseFilter(req, scoped));
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', `attachment; filename="spd-transactions-${Date.now()}.xlsx"`);
  res.send(xlsx);
});

export default router;
