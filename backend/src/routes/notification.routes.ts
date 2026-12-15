import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { authenticateAdmin, getScopedDeviceIds, requirePermission } from '../middleware/auth';

const router = Router();
router.use(authenticateAdmin);

router.get('/', requirePermission('notifications:read'), async (req, res) => {
  const scoped = await getScopedDeviceIds(req.user!);
  const unreadOnly = req.query.unreadOnly === 'true';

  const notifications = await prisma.notification.findMany({
    where: {
      ...(scoped ? { OR: [{ deviceId: { in: scoped } }, { deviceId: null }] } : {}),
      ...(unreadOnly ? { isRead: false } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: { device: { select: { deviceCode: true, location: true } } },
  });

  const unreadCount = await prisma.notification.count({
    where: {
      isRead: false,
      ...(scoped ? { OR: [{ deviceId: { in: scoped } }, { deviceId: null }] } : {}),
    },
  });

  res.json({ notifications, unreadCount });
});

router.patch('/:id/read', requirePermission('notifications:write'), async (req, res) => {
  const updated = await prisma.notification.update({
    where: { id: req.params.id },
    data: { isRead: true, readById: req.user!.id, readAt: new Date() },
  });
  res.json({ notification: updated });
});

router.post('/read-all', requirePermission('notifications:write'), async (req, res) => {
  await prisma.notification.updateMany({
    where: { isRead: false },
    data: { isRead: true, readById: req.user!.id, readAt: new Date() },
  });
  res.json({ ok: true });
});

export default router;
