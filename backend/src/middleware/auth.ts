import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { RoleCode } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../lib/prisma';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  roleCode: RoleCode;
  permissions: string[];
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export async function authenticateAdmin(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const token = authHeader.slice(7).trim();
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET) as { sub: string };
    const user = await prisma.adminUser.findUnique({
      where: { id: decoded.sub },
      include: {
        role: {
          include: {
            permissions: {
              include: { permission: true },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      res.status(401).json({ error: 'Account inactive or not found' });
      return;
    }

    req.user = {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      roleCode: user.role.code,
      permissions: user.role.permissions.map((rp) => rp.permission.key),
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired authentication token' });
  }
}

export function requirePermission(permissionKey: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.user.roleCode === RoleCode.SUPER_ADMIN || req.user.permissions.includes(permissionKey)) {
      next();
      return;
    }
    res.status(403).json({ error: `Forbidden: missing permission '${permissionKey}'` });
  };
}

export function requireRoles(...roles: RoleCode[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (roles.includes(req.user.roleCode)) {
      next();
      return;
    }
    res.status(403).json({ error: 'Forbidden: insufficient role privileges' });
  };
}

export async function getScopedDeviceIds(user: AuthUser): Promise<string[] | null> {
  if (user.roleCode === RoleCode.SUPER_ADMIN || user.roleCode === RoleCode.ACCOUNTANT) {
    return null; // unrestricted
  }
  const assignments = await prisma.deviceAssignment.findMany({
    where: { userId: user.id },
    select: { deviceId: true },
  });
  // If a Device Manager has explicit assignments, restrict to them; otherwise allow viewing all active devices
  if (assignments.length > 0) {
    return assignments.map((a) => a.deviceId);
  }
  return null;
}
