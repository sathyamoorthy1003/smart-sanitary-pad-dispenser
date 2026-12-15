import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { RoleCode } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { authenticateAdmin, requirePermission } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { writeAuditLog } from '../services/auditService';

const router = Router();
router.use(authenticateAdmin);

router.get('/roles', requirePermission('users:read'), async (_req, res) => {
  const roles = await prisma.role.findMany({
    include: { permissions: { include: { permission: true } } },
  });
  res.json({ roles });
});

router.get('/', requirePermission('users:read'), async (_req, res) => {
  const users = await prisma.adminUser.findMany({
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      email: true,
      fullName: true,
      phone: true,
      isActive: true,
      lastLoginAt: true,
      createdAt: true,
      role: { select: { id: true, code: true, name: true } },
      assignedDevices: {
        include: { device: { select: { id: true, deviceCode: true, location: true } } },
      },
    },
  });
  res.json({ users });
});

const createUserSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(2).max(100),
  password: z.string().min(8).max(128),
  phone: z.string().max(20).optional(),
  roleCode: z.nativeEnum(RoleCode),
  assignedDeviceIds: z.array(z.string()).optional(),
});

router.post(
  '/',
  requirePermission('users:write'),
  validateBody(createUserSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof createUserSchema>;
    const role = await prisma.role.findUnique({ where: { code: body.roleCode } });
    if (!role) {
      res.status(400).json({ error: 'Invalid role' });
      return;
    }

    const passwordHash = await bcrypt.hash(body.password, 12);
    try {
      const user = await prisma.$transaction(async (tx) => {
        const created = await tx.adminUser.create({
          data: {
            email: body.email.toLowerCase(),
            fullName: body.fullName,
            passwordHash,
            phone: body.phone,
            roleId: role.id,
          },
          select: {
            id: true,
            email: true,
            fullName: true,
            isActive: true,
            role: { select: { code: true, name: true } },
          },
        });

        if (body.assignedDeviceIds?.length) {
          await tx.deviceAssignment.createMany({
            data: body.assignedDeviceIds.map((deviceId) => ({ userId: created.id, deviceId })),
            skipDuplicates: true,
          });
        }
        return created;
      });

      await writeAuditLog({
        actorId: req.user!.id,
        actorEmail: req.user!.email,
        action: 'ADMIN_USER_CREATED',
        entityType: 'AdminUser',
        entityId: user.id,
        ipAddress: req.ip,
        details: { email: user.email, roleCode: body.roleCode },
      });

      res.status(201).json({ user });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create user' });
    }
  }
);

const updateUserSchema = z.object({
  fullName: z.string().min(2).max(100).optional(),
  isActive: z.boolean().optional(),
  roleCode: z.nativeEnum(RoleCode).optional(),
});

router.patch(
  '/:id',
  requirePermission('users:write'),
  validateBody(updateUserSchema),
  async (req, res) => {
    const body = req.body as z.infer<typeof updateUserSchema>;
    let roleId: string | undefined;
    if (body.roleCode) {
      const role = await prisma.role.findUnique({ where: { code: body.roleCode } });
      if (!role) {
        res.status(400).json({ error: 'Role not found' });
        return;
      }
      roleId = role.id;
    }

    const updated = await prisma.adminUser.update({
      where: { id: req.params.id },
      data: {
        ...(body.fullName ? { fullName: body.fullName } : {}),
        ...(typeof body.isActive === 'boolean' ? { isActive: body.isActive } : {}),
        ...(roleId ? { roleId } : {}),
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        isActive: true,
        role: { select: { code: true, name: true } },
      },
    });

    res.json({ user: updated });
  }
);

export default router;
