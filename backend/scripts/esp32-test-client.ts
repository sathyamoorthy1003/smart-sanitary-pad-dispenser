import crypto from 'crypto';
import dotenv from 'dotenv';
import path from 'path';
import { prisma } from '../src/lib/prisma';
import { rotateDeviceCredentials } from '../src/services/deviceService';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:4000';
const DEVICE_CODE = process.env.ESP32_DEVICE_CODE || 'SPD001';

function verifyCommandSignature(params: {
  hmacSecret: string;
  messageId: string;
  transactionId: string;
  deviceCode: string;
  expiresAt: string;
  signature: string;
}): boolean {
  const canonical = `${params.messageId}|${params.transactionId}|${params.deviceCode}|${params.expiresAt}`;
  const expected = crypto.createHmac('sha256', params.hmacSecret).update(canonical).digest('hex');
  return expected === params.signature;
}

async function resolveCredentials() {
  if (process.env.ESP32_CLIENT_KEY && process.env.ESP32_DEVICE_SECRET && process.env.ESP32_HMAC_SECRET) {
    return {
      deviceCode: DEVICE_CODE,
      clientKey: process.env.ESP32_CLIENT_KEY,
      deviceSecret: process.env.ESP32_DEVICE_SECRET,
      hmacSecret: process.env.ESP32_HMAC_SECRET,
    };
  }

  const device = await prisma.device.findUnique({ where: { deviceCode: DEVICE_CODE } });
  if (!device) {
    throw new Error(`Device ${DEVICE_CODE} not found in database. Seed or register it first.`);
  }

  const creds = await rotateDeviceCredentials({
    deviceId: device.id,
    reason: 'Local ESP32 hardware test client startup',
  });
  await prisma.$disconnect();
  return creds;
}

async function main() {
  const creds = await resolveCredentials();
  const processedTxns = new Set<string>();
  let busy = false;

  const authHeaders = {
    'Content-Type': 'application/json',
    'x-device-code': creds.deviceCode,
    'x-device-key': creds.clientKey,
    'x-device-secret': creds.deviceSecret,
  };

  console.log(`[ESP32-CLIENT] Starting authenticated hardware client for ${creds.deviceCode}`);

  async function sendHeartbeat() {
    try {
      const res = await fetch(`${BACKEND_URL}/api/esp32/heartbeat`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          wifiSsid: 'Campus-IoT-WiFi',
          wifiRssi: -52,
          firmwareVersion: '1.0.0-testclient',
          uptimeSeconds: Math.floor(process.uptime()),
          freeHeapBytes: 184320,
          motorHealthOk: true,
          irSensorOk: true,
        }),
      });
      if (!res.ok) {
        console.error('[ESP32-CLIENT] Heartbeat failed:', res.status, await res.text());
      }
    } catch (err) {
      console.error('[ESP32-CLIENT] Heartbeat error:', err instanceof Error ? err.message : err);
    }
  }

  async function sendFeedback(payload: Record<string, unknown>) {
    const res = await fetch(`${BACKEND_URL}/api/esp32/dispense-feedback`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      console.error('[ESP32-CLIENT] Feedback error:', res.status, await res.text());
    }
  }

  async function pollCommands() {
    if (busy) return;
    try {
      const res = await fetch(`${BACKEND_URL}/api/esp32/commands/pending`, {
        headers: authHeaders,
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        commands?: Array<{
          messageId: string;
          transactionId: string;
          transactionRef: string;
          deviceCode: string;
          expiresAt: string;
          signature: string;
        }>;
      };

      for (const cmd of data.commands || []) {
        if (processedTxns.has(cmd.transactionId)) continue;
        const sigOk = verifyCommandSignature({
          hmacSecret: creds.hmacSecret,
          messageId: cmd.messageId,
          transactionId: cmd.transactionId,
          deviceCode: cmd.deviceCode,
          expiresAt: cmd.expiresAt,
          signature: cmd.signature,
        });
        if (!sigOk) {
          console.error('[ESP32-CLIENT] Rejected command with invalid HMAC signature:', cmd.messageId);
          continue;
        }

        busy = true;
        processedTxns.add(cmd.transactionId);
        console.log(`[ESP32-CLIENT] Verified dispense command ${cmd.messageId} for ${cmd.transactionRef}`);

        await sendFeedback({
          messageId: cmd.messageId,
          transactionId: cmd.transactionId,
          eventType: 'COMMAND_ACKNOWLEDGED',
          detail: 'Authorization HMAC verified by ESP32 test client',
        });

        await new Promise((r) => setTimeout(r, 1000));
        await sendFeedback({
          messageId: cmd.messageId,
          transactionId: cmd.transactionId,
          eventType: 'DISPENSING_STARTED',
          detail: 'Spiral motor energized',
        });

        await new Promise((r) => setTimeout(r, 2000));
        await sendFeedback({
          messageId: cmd.messageId,
          transactionId: cmd.transactionId,
          eventType: 'PRODUCT_DETECTED_AT_CHUTE',
          irMovementDetected: true,
          irChuteDetected: true,
          limitSwitchHit: true,
          motorCurrentMa: 420,
          detail: 'Pad detected at drop & collection chute sensors',
        });

        console.log(`[ESP32-CLIENT] Completed dispense for ${cmd.transactionRef}`);
        busy = false;
      }
    } catch (err) {
      busy = false;
      console.error('[ESP32-CLIENT] Poll error:', err instanceof Error ? err.message : err);
    }
  }

  await sendHeartbeat();
  setInterval(sendHeartbeat, 20000);
  setInterval(pollCommands, 2000);
}

main().catch((err) => {
  console.error('[ESP32-CLIENT] Fatal:', err);
  process.exit(1);
});
