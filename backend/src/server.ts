import http from 'http';
import bcrypt from 'bcryptjs';
import { DeviceOperationalStatus, DispenseEventType } from '@prisma/client';
import { env } from './config/env';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { initWebSocket, emitAdminEvent } from './lib/websocket';
import { initMqttClient } from './lib/mqtt';
import { processDispenseFeedback } from './services/dispenseService';
import { startExpiryMonitor } from './jobs/expiryMonitor';
import { createApp } from './app';

async function authenticateMqttPayload(deviceCode: string, payload: Record<string, unknown>) {
  const clientKey = payload.clientKey as string | undefined;
  const deviceSecret = payload.deviceSecret as string | undefined;
  if (!clientKey || !deviceSecret) return null;

  const cred = await prisma.deviceCredential.findUnique({
    where: { clientKey },
    include: { device: true },
  });
  if (!cred || cred.isRevoked || !cred.device.isActive || cred.device.deviceCode !== deviceCode) {
    return null;
  }
  const ok = await bcrypt.compare(deviceSecret, cred.secretHash);
  return ok ? cred.device : null;
}

async function main() {
  const app = createApp();
  const server = http.createServer(app);

  initWebSocket(server);

  initMqttClient(async (topic, payload) => {
    const parts = topic.split('/');
    if (parts.length !== 3 || parts[0] !== 'dispenser') return;
    const deviceCode = parts[1];
    const kind = parts[2];

    const device = await authenticateMqttPayload(deviceCode, payload);
    if (!device) {
      logger.warn('Rejected unauthenticated MQTT device message', { topic, deviceCode });
      return;
    }

    if (kind === 'heartbeat' || kind === 'telemetry') {
      const now = new Date();
      await prisma.device.update({
        where: { id: device.id },
        data: {
          isOnline: true,
          lastSeenAt: now,
          wifiRssi: typeof payload.wifiRssi === 'number' ? payload.wifiRssi : device.wifiRssi,
          status:
            device.status === DeviceOperationalStatus.OFFLINE
              ? DeviceOperationalStatus.IDLE
              : device.status,
        },
      });
      await prisma.deviceTelemetry.create({
        data: {
          deviceId: device.id,
          wifiRssi: typeof payload.wifiRssi === 'number' ? payload.wifiRssi : undefined,
          uptimeSeconds: typeof payload.uptimeSeconds === 'number' ? payload.uptimeSeconds : undefined,
          freeHeapBytes: typeof payload.freeHeapBytes === 'number' ? payload.freeHeapBytes : undefined,
          motorHealthOk: typeof payload.motorHealthOk === 'boolean' ? payload.motorHealthOk : true,
          irSensorOk: typeof payload.irSensorOk === 'boolean' ? payload.irSensorOk : true,
          estimatedUnits: typeof payload.estimatedUnits === 'number' ? payload.estimatedUnits : undefined,
        },
      });
      emitAdminEvent('device:status', {
        deviceId: device.id,
        deviceCode: device.deviceCode,
        isOnline: true,
        lastSeenAt: now.toISOString(),
      });
    } else if (kind === 'dispense-result') {
      const messageId = String(payload.messageId || '');
      const transactionId = String(payload.transactionId || '');
      const eventType = payload.eventType as DispenseEventType;
      if (!messageId || !transactionId || !eventType) return;

      await processDispenseFeedback(device.id, {
        messageId,
        transactionId,
        eventType,
        irMovementDetected:
          typeof payload.irMovementDetected === 'boolean' ? payload.irMovementDetected : undefined,
        irChuteDetected:
          typeof payload.irChuteDetected === 'boolean' ? payload.irChuteDetected : undefined,
        limitSwitchHit:
          typeof payload.limitSwitchHit === 'boolean' ? payload.limitSwitchHit : undefined,
        motorCurrentMa:
          typeof payload.motorCurrentMa === 'number' ? payload.motorCurrentMa : undefined,
        estimatedUnits:
          typeof payload.estimatedUnits === 'number' ? payload.estimatedUnits : undefined,
        detail: typeof payload.detail === 'string' ? payload.detail : undefined,
      });
    }
  });

  const monitorTimer = startExpiryMonitor();

  server.listen(env.PORT, () => {
    logger.info(`SPD Backend listening on http://localhost:${env.PORT}`);
  });

  const shutdown = async () => {
    clearInterval(monitorTimer);
    server.close();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  logger.error('Fatal server startup error', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
