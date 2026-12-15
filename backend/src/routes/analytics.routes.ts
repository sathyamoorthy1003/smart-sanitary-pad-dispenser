import { Router } from 'express';
import { authenticateAdmin, getScopedDeviceIds, requirePermission } from '../middleware/auth';
import { getAnalyticsSeries, getDashboardOverview } from '../services/analyticsService';

const router = Router();
router.use(authenticateAdmin);

router.get('/overview', requirePermission('overview:read'), async (req, res) => {
  const scoped = await getScopedDeviceIds(req.user!);
  const overview = await getDashboardOverview(scoped);
  res.json({ overview });
});

router.get('/series', requirePermission('analytics:read'), async (req, res) => {
  const scoped = await getScopedDeviceIds(req.user!);
  const days = req.query.days ? Math.min(365, Math.max(1, Number(req.query.days))) : 30;
  const series = await getAnalyticsSeries({ scopedDeviceIds: scoped, days });
  res.json(series);
});

export default router;
