import { DispenseCommandStatus, PaymentStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';

export async function getDashboardOverview(scopedDeviceIds: string[] | null) {
  const deviceFilter = scopedDeviceIds ? { id: { in: scopedDeviceIds } } : undefined;
  const txnDeviceFilter = scopedDeviceIds ? { deviceId: { in: scopedDeviceIds } } : {};

  const now = new Date();
  const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  const [
    totalDevices,
    onlineDevices,
    totalPaidAgg,
    todayPaidAgg,
    failedPayments,
    pendingDispensing,
    failedDispensing,
    completedDispensing,
    reconciliationCount,
    refundedAgg,
  ] = await Promise.all([
    prisma.device.count({ where: { ...deviceFilter, status: { not: 'RETIRED' } } }),
    prisma.device.count({ where: { ...deviceFilter, isOnline: true, isActive: true } }),
    prisma.paymentTransaction.aggregate({
      where: { ...txnDeviceFilter, status: PaymentStatus.PAID },
      _count: { id: true },
      _sum: { amountPaise: true },
    }),
    prisma.paymentTransaction.aggregate({
      where: { ...txnDeviceFilter, status: PaymentStatus.PAID, paidAt: { gte: startOfToday } },
      _count: { id: true },
      _sum: { amountPaise: true },
    }),
    prisma.paymentTransaction.count({
      where: { ...txnDeviceFilter, status: PaymentStatus.PAYMENT_FAILED },
    }),
    prisma.dispensingCommand.count({
      where: {
        ...txnDeviceFilter,
        status: {
          in: [
            DispenseCommandStatus.QUEUED,
            DispenseCommandStatus.DISPATCHED,
            DispenseCommandStatus.ACKNOWLEDGED,
            DispenseCommandStatus.DISPENSING_STARTED,
          ],
        },
      },
    }),
    prisma.dispensingCommand.count({
      where: {
        ...txnDeviceFilter,
        status: { in: [DispenseCommandStatus.FAILED, DispenseCommandStatus.EXPIRED] },
      },
    }),
    prisma.dispensingCommand.count({
      where: {
        ...txnDeviceFilter,
        status: {
          in: [
            DispenseCommandStatus.DISPENSED_CONFIRMED,
            DispenseCommandStatus.DISPENSED_COLLECTION_NOT_CONFIRMED,
          ],
        },
      },
    }),
    prisma.paymentTransaction.count({
      where: { ...txnDeviceFilter, reconciliationNeeded: true },
    }),
    prisma.paymentTransaction.aggregate({
      where: {
        ...txnDeviceFilter,
        status: { in: [PaymentStatus.REFUNDED, PaymentStatus.REFUND_PENDING] },
      },
      _count: { id: true },
      _sum: { amountPaise: true },
    }),
  ]);

  return {
    totalDevices,
    onlineDevices,
    offlineDevices: Math.max(0, totalDevices - onlineDevices),
    totalSuccessfulPayments: totalPaidAgg._count.id,
    failedPayments,
    totalProductsDispensed: completedDispensing,
    totalRevenuePaise: totalPaidAgg._sum.amountPaise ?? 0,
    todayRevenuePaise: todayPaidAgg._sum.amountPaise ?? 0,
    todaySuccessfulPayments: todayPaidAgg._count.id,
    pendingDispensingOperations: pendingDispensing,
    failedDispensingOperations: failedDispensing,
    paymentsRequiringReconciliation: reconciliationCount,
    refundedCount: refundedAgg._count.id,
    refundedAmountPaise: refundedAgg._sum.amountPaise ?? 0,
  };
}

export async function getAnalyticsSeries(params: {
  scopedDeviceIds: string[] | null;
  days?: number;
}) {
  const days = params.days ?? 30;
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const txnFilter = params.scopedDeviceIds ? { deviceId: { in: params.scopedDeviceIds } } : {};

  const txns = await prisma.paymentTransaction.findMany({
    where: {
      ...txnFilter,
      createdAt: { gte: since },
    },
    select: {
      amountPaise: true,
      status: true,
      paidAt: true,
      createdAt: true,
      deviceId: true,
      device: { select: { deviceCode: true, location: true } },
    },
  });

  const dailyMap = new Map<
    string,
    { date: string; revenuePaise: number; successCount: number; failedCount: number }
  >();
  const deviceMap = new Map<
    string,
    { deviceCode: string; location: string; successfulPayments: number; revenuePaise: number }
  >();
  const statusCounts: Record<string, number> = {};

  for (const t of txns) {
    statusCounts[t.status] = (statusCounts[t.status] ?? 0) + 1;

    const dateKey = (t.paidAt ?? t.createdAt).toISOString().slice(0, 10);
    const day = dailyMap.get(dateKey) ?? {
      date: dateKey,
      revenuePaise: 0,
      successCount: 0,
      failedCount: 0,
    };

    if (t.status === PaymentStatus.PAID) {
      day.revenuePaise += t.amountPaise;
      day.successCount += 1;

      const dev = deviceMap.get(t.device.deviceCode) ?? {
        deviceCode: t.device.deviceCode,
        location: t.device.location,
        successfulPayments: 0,
        revenuePaise: 0,
      };
      dev.successfulPayments += 1;
      dev.revenuePaise += t.amountPaise;
      deviceMap.set(t.device.deviceCode, dev);
    } else if (t.status === PaymentStatus.PAYMENT_FAILED) {
      day.failedCount += 1;
    }

    dailyMap.set(dateKey, day);
  }

  const dailySeries = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  // Weekly aggregation (ISO week start YYYY-MM-DD)
  const weeklyMap = new Map<string, { week: string; revenuePaise: number; successCount: number }>();
  const monthlyMap = new Map<string, { month: string; revenuePaise: number; successCount: number }>();
  const yearlyMap = new Map<string, { year: string; revenuePaise: number; successCount: number }>();

  for (const d of dailySeries) {
    const dt = new Date(`${d.date}T00:00:00Z`);
    const dayOfWeek = dt.getUTCDay();
    const diffToMon = (dayOfWeek + 6) % 7;
    const monday = new Date(dt.getTime() - diffToMon * 86400000);
    const weekKey = monday.toISOString().slice(0, 10);
    const w = weeklyMap.get(weekKey) ?? { week: weekKey, revenuePaise: 0, successCount: 0 };
    w.revenuePaise += d.revenuePaise;
    w.successCount += d.successCount;
    weeklyMap.set(weekKey, w);

    const monthKey = d.date.slice(0, 7);
    const m = monthlyMap.get(monthKey) ?? { month: monthKey, revenuePaise: 0, successCount: 0 };
    m.revenuePaise += d.revenuePaise;
    m.successCount += d.successCount;
    monthlyMap.set(monthKey, m);

    const yearKey = d.date.slice(0, 4);
    const y = yearlyMap.get(yearKey) ?? { year: yearKey, revenuePaise: 0, successCount: 0 };
    y.revenuePaise += d.revenuePaise;
    y.successCount += d.successCount;
    yearlyMap.set(yearKey, y);
  }

  const dispenseGroups = await prisma.dispensingCommand.groupBy({
    by: ['status'],
    where: {
      ...txnFilter,
      createdAt: { gte: since },
    },
    _count: { id: true },
  });

  return {
    dailySeries,
    weeklySeries: Array.from(weeklyMap.values()),
    monthlySeries: Array.from(monthlyMap.values()),
    yearlySeries: Array.from(yearlyMap.values()),
    deviceRevenue: Array.from(deviceMap.values()).sort((a, b) => b.revenuePaise - a.revenuePaise),
    paymentStatusBreakdown: statusCounts,
    dispensingStats: dispenseGroups.map((g) => ({
      status: g.status,
      count: g._count.id,
    })),
  };
}
