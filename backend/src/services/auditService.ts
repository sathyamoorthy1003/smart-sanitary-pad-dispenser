import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';

export async function writeAuditLog(params: {
  actorId?: string;
  actorEmail?: string;
  action: string;
  entityType: string;
  entityId?: string;
  ipAddress?: string;
  details?: Record<string, unknown>;
}) {
  return prisma.auditLog.create({
    data: {
      actorId: params.actorId,
      actorEmail: params.actorEmail,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      ipAddress: params.ipAddress,
      details: params.details as Prisma.InputJsonValue | undefined,
    },
  });
}
