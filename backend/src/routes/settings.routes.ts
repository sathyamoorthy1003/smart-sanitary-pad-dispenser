import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticateAdmin, requirePermission } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { writeAuditLog } from '../services/auditService';

const router = Router();
router.use(authenticateAdmin);

router.get('/', requirePermission('settings:read'), async (_req, res) => {
  const settings = await prisma.systemSetting.findMany({ orderBy: { key: 'asc' } });
  const auditLogs = await prisma.auditLog.findMany({
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  res.json({ settings, auditLogs });
});

const updateSettingsSchema = z.object({
  settings: z.array(
    z.object({
      key: z.string().min(1),
      value: z.string(),
    })
  ),
});

router.put(
  '/',
  requirePermission('settings:write'),
  validateBody(updateSettingsSchema),
  async (req, res) => {
    const { settings } = req.body as z.infer<typeof updateSettingsSchema>;
    for (const item of settings) {
      await prisma.systemSetting.upsert({
        where: { key: item.key },
        update: { value: item.value },
        create: { key: item.key, value: item.value },
      });
    }

    await writeAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'SETTINGS_UPDATED',
      entityType: 'SystemSetting',
      ipAddress: req.ip,
      details: { updatedKeys: settings.map((s) => s.key) },
    });

    res.json({ ok: true });
  }
);

export default router;
