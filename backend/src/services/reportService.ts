import ExcelJS from 'exceljs';
import { DispenseCommandStatus, PaymentStatus, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';

export interface TransactionQueryFilter {
  scopedDeviceIds?: string[] | null;
  datePreset?: string;
  startDate?: string;
  endDate?: string;
  deviceCode?: string;
  paymentStatus?: PaymentStatus;
  dispenseStatus?: DispenseCommandStatus;
  search?: string;
  page?: number;
  pageSize?: number;
}

export function buildTransactionWhere(filter: TransactionQueryFilter): Prisma.PaymentTransactionWhereInput {
  const where: Prisma.PaymentTransactionWhereInput = {};

  if (filter.scopedDeviceIds) {
    where.deviceId = { in: filter.scopedDeviceIds };
  }

  if (filter.deviceCode) {
    where.device = { deviceCode: filter.deviceCode };
  }

  if (filter.paymentStatus) {
    where.status = filter.paymentStatus;
  }

  if (filter.dispenseStatus) {
    where.dispensingCommand = { status: filter.dispenseStatus };
  }

  const now = new Date();
  const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  if (filter.datePreset === 'today') {
    where.createdAt = { gte: startOfToday };
  } else if (filter.datePreset === 'yesterday') {
    const startOfYesterday = new Date(startOfToday.getTime() - 86400000);
    where.createdAt = { gte: startOfYesterday, lt: startOfToday };
  } else if (filter.datePreset === 'last7days') {
    where.createdAt = { gte: new Date(now.getTime() - 7 * 86400000) };
  } else if (filter.datePreset === 'last30days') {
    where.createdAt = { gte: new Date(now.getTime() - 30 * 86400000) };
  } else if (filter.startDate || filter.endDate) {
    where.createdAt = {
      ...(filter.startDate ? { gte: new Date(filter.startDate) } : {}),
      ...(filter.endDate ? { lte: new Date(filter.endDate) } : {}),
    };
  }

  if (filter.search) {
    const q = filter.search.trim();
    where.OR = [
      { transactionRef: { contains: q, mode: 'insensitive' } },
      { razorpayOrderId: { contains: q, mode: 'insensitive' } },
      { razorpayPaymentId: { contains: q, mode: 'insensitive' } },
      { device: { deviceCode: { contains: q, mode: 'insensitive' } } },
      { device: { location: { contains: q, mode: 'insensitive' } } },
    ];
  }

  return where;
}

export async function queryTransactions(filter: TransactionQueryFilter) {
  const page = Math.max(1, filter.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, filter.pageSize ?? 25));
  const where = buildTransactionWhere(filter);

  const [total, items] = await Promise.all([
    prisma.paymentTransaction.count({ where }),
    prisma.paymentTransaction.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        device: { select: { deviceCode: true, location: true, name: true } },
        dispensingCommand: {
          select: {
            id: true,
            messageId: true,
            status: true,
            sensorConfirmed: true,
            collectionConfirmed: true,
            failureReason: true,
            dispatchedAt: true,
            completedAt: true,
          },
        },
        refunds: true,
      },
    }),
  ]);

  return {
    items,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

function escapeCsv(val: unknown): string {
  const str = val === null || val === undefined ? '' : String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function generateTransactionsCsv(filter: TransactionQueryFilter): Promise<string> {
  const where = buildTransactionWhere(filter);
  const rows = await prisma.paymentTransaction.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: 5000,
    include: {
      device: { select: { deviceCode: true, location: true } },
      dispensingCommand: true,
    },
  });

  const headers = [
    'Transaction Ref',
    'Razorpay Order ID',
    'Razorpay Payment ID',
    'Device ID',
    'Location',
    'Product Name',
    'Amount (INR)',
    'Payment Method',
    'Payment Status',
    'Paid At (UTC)',
    'Dispense Command At (UTC)',
    'Dispensing Status',
    'Sensor Confirmed',
    'Collection Confirmed',
    'Failure Reason',
  ];

  const lines = [headers.map(escapeCsv).join(',')];

  for (const r of rows) {
    lines.push(
      [
        r.transactionRef,
        r.razorpayOrderId,
        r.razorpayPaymentId ?? '',
        r.device.deviceCode,
        r.device.location,
        r.productNameSnapshot,
        (r.amountPaise / 100).toFixed(2),
        r.paymentMethod ?? '',
        r.status,
        r.paidAt?.toISOString() ?? '',
        r.dispensingCommand?.dispatchedAt?.toISOString() ?? '',
        r.dispensingCommand?.status ?? '',
        r.dispensingCommand ? String(r.dispensingCommand.sensorConfirmed) : '',
        r.dispensingCommand ? String(r.dispensingCommand.collectionConfirmed) : '',
        r.dispensingCommand?.failureReason ?? r.failureReason ?? '',
      ]
        .map(escapeCsv)
        .join(',')
    );
  }

  return lines.join('\n');
}

export async function generateTransactionsExcel(filter: TransactionQueryFilter): Promise<Buffer> {
  const where = buildTransactionWhere(filter);
  const rows = await prisma.paymentTransaction.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: 5000,
    include: {
      device: { select: { deviceCode: true, location: true } },
      dispensingCommand: true,
    },
  });

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Smart Sanitary Pad Dispenser Platform';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Transactions');
  sheet.columns = [
    { header: 'Transaction Ref', key: 'transactionRef', width: 26 },
    { header: 'Razorpay Payment ID', key: 'razorpayPaymentId', width: 22 },
    { header: 'Razorpay Order ID', key: 'razorpayOrderId', width: 22 },
    { header: 'Device ID', key: 'deviceCode', width: 12 },
    { header: 'Location', key: 'location', width: 26 },
    { header: 'Product', key: 'productName', width: 28 },
    { header: 'Price (INR)', key: 'amountInr', width: 14 },
    { header: 'Method', key: 'method', width: 12 },
    { header: 'Payment Status', key: 'paymentStatus', width: 18 },
    { header: 'Payment Time (UTC)', key: 'paidAt', width: 24 },
    { header: 'Dispense Status', key: 'dispenseStatus', width: 26 },
    { header: 'Sensor Confirmed', key: 'sensorConfirmed', width: 16 },
    { header: 'Failure Reason', key: 'failureReason', width: 32 },
  ];

  sheet.getRow(1).font = { bold: true };

  for (const r of rows) {
    sheet.addRow({
      transactionRef: r.transactionRef,
      razorpayPaymentId: r.razorpayPaymentId ?? '',
      razorpayOrderId: r.razorpayOrderId,
      deviceCode: r.device.deviceCode,
      location: r.device.location,
      productName: r.productNameSnapshot,
      amountInr: Number((r.amountPaise / 100).toFixed(2)),
      method: r.paymentMethod ?? '',
      paymentStatus: r.status,
      paidAt: r.paidAt?.toISOString() ?? '',
      dispenseStatus: r.dispensingCommand?.status ?? 'N/A',
      sensorConfirmed: r.dispensingCommand ? String(r.dispensingCommand.sensorConfirmed) : 'N/A',
      failureReason: r.dispensingCommand?.failureReason ?? r.failureReason ?? '',
    });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
