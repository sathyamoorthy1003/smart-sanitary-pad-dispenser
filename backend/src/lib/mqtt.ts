import mqtt, { MqttClient } from 'mqtt';
import crypto from 'crypto';
import { env } from '../config/env';
import { logger } from './logger';

let client: MqttClient | null = null;

export type MqttMessageHandler = (topic: string, payload: Record<string, unknown>) => Promise<void>;

export function initMqttClient(onMessage: MqttMessageHandler): MqttClient {
  if (client) return client;

  client = mqtt.connect(env.MQTT_BROKER_URL, {
    username: env.MQTT_USERNAME || undefined,
    password: env.MQTT_PASSWORD || undefined,
    rejectUnauthorized: env.MQTT_TLS_REJECT_UNAUTHORIZED,
    reconnectPeriod: 5000,
    connectTimeout: 5000,
    clientId: `spd_backend_${crypto.randomBytes(4).toString('hex')}`,
  });

  client.on('connect', () => {
    logger.info('Connected to MQTT broker', { broker: env.MQTT_BROKER_URL });
    client?.subscribe(
      ['dispenser/+/heartbeat', 'dispenser/+/dispense-result', 'dispenser/+/telemetry'],
      { qos: 1 },
      (err) => {
        if (err) {
          logger.error('MQTT subscription error', { error: err.message });
        }
      }
    );
  });

  client.on('error', (err) => {
    // Log cleanly without crashing backend if broker is offline during local dev
    logger.warn('MQTT client connection warning', { error: err.message });
  });

  client.on('message', async (topic, buffer) => {
    try {
      const parsed = JSON.parse(buffer.toString('utf8')) as Record<string, unknown>;
      await onMessage(topic, parsed);
    } catch (err) {
      logger.error('Failed to process MQTT message', {
        topic,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return client;
}

export function publishMqttCommand(deviceCode: string, payload: Record<string, unknown>): boolean {
  if (!client || !client.connected) {
    return false;
  }
  const topic = `dispenser/${deviceCode}/command`;
  client.publish(topic, JSON.stringify(payload), { qos: 1, retain: false });
  return true;
}

export function signDeviceCommandPayload(params: {
  hmacSecret: string;
  messageId: string;
  transactionId: string;
  deviceCode: string;
  expiresAtIso: string;
}): string {
  const canonical = `${params.messageId}|${params.transactionId}|${params.deviceCode}|${params.expiresAtIso}`;
  return crypto.createHmac('sha256', params.hmacSecret).update(canonical).digest('hex');
}
