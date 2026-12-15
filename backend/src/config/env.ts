import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  FRONTEND_URL: z.string().default('http://localhost:3000'),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 chars'),
  JWT_EXPIRES_IN: z.string().default('12h'),
  RAZORPAY_KEY_ID: z.string().min(1, 'RAZORPAY_KEY_ID is required'),
  RAZORPAY_KEY_SECRET: z.string().min(1, 'RAZORPAY_KEY_SECRET is required'),
  RAZORPAY_WEBHOOK_SECRET: z.string().default(''),
  MQTT_BROKER_URL: z.string().default('mqtt://localhost:1883'),
  MQTT_USERNAME: z.string().optional(),
  MQTT_PASSWORD: z.string().optional(),
  MQTT_TLS_REJECT_UNAUTHORIZED: z
    .string()
    .transform((v) => v !== 'false')
    .default('true'),
  PAYMENT_SESSION_TTL_SECONDS: z.coerce.number().int().positive().default(600),
  DISPENSE_COMMAND_TTL_SECONDS: z.coerce.number().int().positive().default(120),
  DEVICE_OFFLINE_THRESHOLD_SECONDS: z.coerce.number().int().positive().default(90),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  if (process.env.NODE_ENV !== 'test') {
    process.exit(1);
  }
}

export const env = parsed.success
  ? parsed.data
  : {
      NODE_ENV: 'test' as const,
      PORT: 4000,
      DATABASE_URL: process.env.DATABASE_URL || 'postgresql://localhost:5432/test',
      FRONTEND_URL: process.env.FRONTEND_URL || 'http://localhost:3000',
      JWT_SECRET: process.env.JWT_SECRET || 'test_jwt_secret_key_for_unit_tests_only',
      JWT_EXPIRES_IN: '12h',
      RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID || 'rzp_test_dummy',
      RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET || 'dummy_secret',
      RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET || 'dummy_webhook_secret',
      MQTT_BROKER_URL: 'mqtt://localhost:1883',
      MQTT_USERNAME: undefined,
      MQTT_PASSWORD: undefined,
      MQTT_TLS_REJECT_UNAUTHORIZED: true,
      PAYMENT_SESSION_TTL_SECONDS: 600,
      DISPENSE_COMMAND_TTL_SECONDS: 120,
      DEVICE_OFFLINE_THRESHOLD_SECONDS: 90,
    };
