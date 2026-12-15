import { PrismaClient, RoleCode } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

const PERMISSIONS = [
  { key: 'overview:read', description: 'View overview dashboard' },
  { key: 'devices:read', description: 'View dispenser devices and status' },
  { key: 'devices:write', description: 'Register, edit, activate/deactivate, and retire devices' },
  { key: 'credentials:manage', description: 'Provision and revoke ESP32 credentials' },
  { key: 'prices:read', description: 'View device prices' },
  { key: 'prices:write', description: 'Update product and device prices' },
  { key: 'transactions:read', description: 'View payment transactions' },
  { key: 'refunds:write', description: 'Initiate Razorpay refunds' },
  { key: 'dispensing:read', description: 'View dispensing commands and sensor events' },
  { key: 'inventory:read', description: 'View dispenser inventory levels' },
  { key: 'inventory:write', description: 'Record refills and adjust inventory thresholds' },
  { key: 'analytics:read', description: 'View revenue and analytics charts' },
  { key: 'reports:export', description: 'Download CSV and Excel reports' },
  { key: 'notifications:read', description: 'View notifications' },
  { key: 'notifications:write', description: 'Acknowledge/read notifications' },
  { key: 'users:read', description: 'View administrator users' },
  { key: 'users:write', description: 'Create and manage administrator users and roles' },
  { key: 'settings:read', description: 'View platform settings and audit logs' },
  { key: 'settings:write', description: 'Modify platform settings' },
];

const ROLE_PERMISSION_MAP: Record<RoleCode, string[]> = {
  SUPER_ADMIN: PERMISSIONS.map((p) => p.key),
  DEVICE_MANAGER: [
    'overview:read',
    'devices:read',
    'devices:write',
    'prices:read',
    'transactions:read',
    'dispensing:read',
    'inventory:read',
    'inventory:write',
    'notifications:read',
    'notifications:write',
  ],
  ACCOUNTANT: [
    'overview:read',
    'devices:read',
    'prices:read',
    'transactions:read',
    'dispensing:read',
    'inventory:read',
    'refunds:write',
    'analytics:read',
    'reports:export',
    'notifications:read',
  ],
};

async function main() {
  console.log('Seeding RBAC roles, permissions, default admin, products, and system settings...');

  for (const perm of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { key: perm.key },
      update: { description: perm.description },
      create: perm,
    });
  }

  const allPerms = await prisma.permission.findMany();
  const permByKey = new Map(allPerms.map((p) => [p.key, p.id]));

  const rolesMeta: Array<{ code: RoleCode; name: string; description: string }> = [
    {
      code: RoleCode.SUPER_ADMIN,
      name: 'Super Administrator',
      description: 'Full access to devices, prices, users, transactions, refunds, and system settings.',
    },
    {
      code: RoleCode.DEVICE_MANAGER,
      name: 'Device Manager',
      description: 'Monitor assigned devices, check dispensing status, view payments, and manage inventory.',
    },
    {
      code: RoleCode.ACCOUNTANT,
      name: 'Accountant',
      description: 'View payment records, monitor revenue, download financial reports, and view refunds.',
    },
  ];

  for (const r of rolesMeta) {
    const role = await prisma.role.upsert({
      where: { code: r.code },
      update: { name: r.name, description: r.description },
      create: r,
    });

    const targetKeys = ROLE_PERMISSION_MAP[r.code];
    for (const key of targetKeys) {
      const permId = permByKey.get(key);
      if (!permId) continue;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: permId } },
        update: {},
        create: { roleId: role.id, permissionId: permId },
      });
    }
  }

  const superAdminRole = await prisma.role.findUniqueOrThrow({ where: { code: RoleCode.SUPER_ADMIN } });
  const defaultAdminEmail = process.env.DEFAULT_ADMIN_EMAIL || 'admin@spddispenser.com';
  const defaultAdminPassword = process.env.DEFAULT_ADMIN_PASSWORD || 'Admin@123456';
  const passwordHash = await bcrypt.hash(defaultAdminPassword, 12);

  await prisma.adminUser.upsert({
    where: { email: defaultAdminEmail },
    update: {},
    create: {
      email: defaultAdminEmail,
      fullName: 'System Super Administrator',
      passwordHash,
      roleId: superAdminRole.id,
      isActive: true,
    },
  });

  // Dedicated read-only reviewer/accountant test login for gateway verification
  const accountantRole = await prisma.role.findUniqueOrThrow({ where: { code: RoleCode.ACCOUNTANT } });
  const reviewerEmail = process.env.REVIEWER_ADMIN_EMAIL || 'reviewer@spddispenser.com';
  const reviewerPassword = process.env.REVIEWER_ADMIN_PASSWORD || 'Review@123456';
  const reviewerHash = await bcrypt.hash(reviewerPassword, 12);

  await prisma.adminUser.upsert({
    where: { email: reviewerEmail },
    update: {
      roleId: accountantRole.id,
      isActive: true,
    },
    create: {
      email: reviewerEmail,
      fullName: 'Razorpay Verification Reviewer',
      passwordHash: reviewerHash,
      roleId: accountantRole.id,
      isActive: true,
    },
  });

  // Seed default catalog products (no fake payments or transactions)
  const regularPad = await prisma.product.upsert({
    where: { sku: 'SPD-PAD-REG' },
    update: {},
    create: {
      sku: 'SPD-PAD-REG',
      name: 'Ultra-Thin Sanitary Pad (Regular)',
      description: 'Individually sealed hygienic cotton sanitary pad.',
      unitLabel: '1 Pad',
      defaultPricePaise: 1000, // ₹10.00
    },
  });

  await prisma.product.upsert({
    where: { sku: 'SPD-PAD-XL' },
    update: {},
    create: {
      sku: 'SPD-PAD-XL',
      name: 'Overnight Sanitary Pad (XL)',
      description: 'Extra-long absorption hygienic sanitary pad.',
      unitLabel: '1 Pad',
      defaultPricePaise: 1500, // ₹15.00
    },
  });

  // Register initial dispenser SPD001 if not already present (no fake transactions)
  const existingSpd001 = await prisma.device.findUnique({ where: { deviceCode: 'SPD001' } });
  if (!existingSpd001) {
    const dev = await prisma.device.create({
      data: {
        deviceCode: 'SPD001',
        name: 'Main Campus Dispenser 01',
        location: 'Academic Block A — Restroom Wing',
        floorOrZone: 'Ground Floor',
        productId: regularPad.id,
        entryQrUrl: `${process.env.FRONTEND_URL || 'http://localhost:3000'}/pay/SPD001`,
        isActive: true,
        isOnline: true,
        status: 'IDLE',
        lastSeenAt: new Date(),
      },
    });
    await prisma.devicePrice.create({
      data: {
        deviceId: dev.id,
        pricePaise: 1000,
        currency: 'INR',
        isCurrent: true,
        reason: 'Initial provisioned price',
      },
    });
    await prisma.inventory.create({
      data: {
        deviceId: dev.id,
        initialStock: 50,
        currentStock: 50,
        capacity: 50,
        lowStockThreshold: 10,
      },
    });
  }

  const defaultSettings = [
    { key: 'razorpay_mode', value: 'test', description: 'Razorpay environment mode (test or live)' },
    { key: 'payment_session_ttl_seconds', value: '600', description: 'QR session expiry window in seconds' },
    { key: 'dispense_command_ttl_seconds', value: '120', description: 'Maximum time for offline/queued dispense authorization' },
    { key: 'device_offline_threshold_seconds', value: '90', description: 'Seconds without heartbeat before marking device offline' },
    { key: 'default_low_stock_threshold', value: '10', description: 'Default unit count for low-inventory alerts' },
    { key: 'display_timezone', value: 'Asia/Kolkata', description: 'Default administrator display timezone' },
  ];

  for (const s of defaultSettings) {
    await prisma.systemSetting.upsert({
      where: { key: s.key },
      update: {},
      create: s,
    });
  }

  console.log(`Seed complete. Super Admin: ${defaultAdminEmail}`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
