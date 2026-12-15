import { NotificationSeverity, NotificationType, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { emitAdminEvent } from '../lib/websocket';

export async function createNotification(params: {
  type: NotificationType;
  severity: NotificationSeverity;
  title: string;
  message: string;
  deviceId?: string;
  metadata?: Record<string, unknown>;
}) {
  const notification = await prisma.notification.create({
    data: {
      type: params.type,
      severity: params.severity,
      title: params.title,
      message: params.message,
      deviceId: params.deviceId,
      metadata: params.metadata as Prisma.InputJsonValue | undefined,
    },
    include: {
      device: {
        select: { deviceCode: true, location: true },
      },
    },
  });

  emitAdminEvent('notification:new', notification);
  return notification;
}
