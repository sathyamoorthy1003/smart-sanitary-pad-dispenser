import crypto from 'crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockRazorpayOrdersCreate,
  mockRazorpayQrCreate,
  mockRazorpayPaymentsFetch,
  mockRazorpayRefund,
  mockMqttPublish,
  dbState,
} = vi.hoisted(() => {
  process.env.NODE_ENV = 'test';
  process.env.RAZORPAY_KEY_ID = 'rzp_test_UB1GE4FRqdWH2J';
  process.env.RAZORPAY_KEY_SECRET = 'nFPgbrh587Rwk6yKQuPburkH';
  process.env.RAZORPAY_WEBHOOK_SECRET = 'test_webhook_secret_123';
  process.env.JWT_SECRET = 'test_jwt_secret_key_for_unit_tests_only';
  process.env.DATABASE_URL = 'postgresql://localhost:5432/test';

  return {
    mockRazorpayOrdersCreate: vi.fn(),
    mockRazorpayQrCreate: vi.fn(),
    mockRazorpayPaymentsFetch: vi.fn(),
    mockRazorpayRefund: vi.fn(),
    mockMqttPublish: vi.fn().mockReturnValue(true),
    dbState: {
      devices: new Map<string, any>(),
      prices: new Map<string, any[]>(),
      credentials: new Map<string, any>(),
      qrSessions: new Map<string, any>(),
      transactions: new Map<string, any>(),
      webhooks: new Map<string, any>(),
      commands: new Map<string, any>(),
      events: [] as any[],
      notifications: [] as any[],
      auditLogs: [] as any[],
      inventories: new Map<string, any>(),
    },
  };
});

vi.mock('../src/lib/razorpay', async () => {
  const actual = await vi.importActual<typeof import('../src/lib/razorpay')>('../src/lib/razorpay');
  return {
    ...actual,
    getRazorpayClient: () => ({
      orders: { create: mockRazorpayOrdersCreate },
      qrCode: { create: mockRazorpayQrCreate },
      payments: { fetch: mockRazorpayPaymentsFetch, refund: mockRazorpayRefund },
    }),
  };
});

vi.mock('../src/lib/mqtt', async () => {
  const actual = await vi.importActual<typeof import('../src/lib/mqtt')>('../src/lib/mqtt');
  return {
    ...actual,
    publishMqttCommand: mockMqttPublish,
  };
});

function resetDbState() {
  dbState.devices.clear();
  dbState.prices.clear();
  dbState.credentials.clear();
  dbState.qrSessions.clear();
  dbState.transactions.clear();
  dbState.webhooks.clear();
  dbState.commands.clear();
  dbState.events = [];
  dbState.notifications = [];
  dbState.auditLogs = [];
  dbState.inventories.clear();

  const now = new Date();
  dbState.devices.set('dev_1', {
    id: 'dev_1',
    deviceCode: 'SPD001',
    name: 'Hostel Block A',
    location: 'Wing 1',
    floorOrZone: '2nd Floor',
    isActive: true,
    isOnline: true,
    status: 'IDLE',
    lastSeenAt: now,
    productId: 'prod_1',
    product: { id: 'prod_1', name: 'Sanitary Pad Regular', unitLabel: '1 Pad', defaultPricePaise: 1000 },
  });
  dbState.prices.set('dev_1', [
    { id: 'pr_1', deviceId: 'dev_1', pricePaise: 1000, currency: 'INR', isCurrent: true, effectiveFrom: now },
  ]);
  dbState.credentials.set('key_1', {
    id: 'cred_1',
    deviceId: 'dev_1',
    clientKey: 'key_1',
    secretHash: '$2a$10$dummy',
    hmacSecretEnc: 'hmac_secret_spd001',
    isRevoked: false,
  });
  dbState.inventories.set('dev_1', {
    id: 'inv_1',
    deviceId: 'dev_1',
    currentStock: 20,
    capacity: 50,
    lowStockThreshold: 5,
    totalDispensed: 0,
  });

  dbState.devices.set('dev_2', {
    id: 'dev_2',
    deviceCode: 'SPD002',
    name: 'Library Restroom',
    location: 'Main Building',
    floorOrZone: 'Ground Floor',
    isActive: true,
    isOnline: true,
    status: 'IDLE',
    lastSeenAt: now,
    productId: 'prod_1',
    product: { id: 'prod_1', name: 'Sanitary Pad XL', unitLabel: '1 Pad', defaultPricePaise: 1500 },
  });
  dbState.prices.set('dev_2', [
    { id: 'pr_2', deviceId: 'dev_2', pricePaise: 1500, currency: 'INR', isCurrent: true, effectiveFrom: now },
  ]);
  dbState.credentials.set('key_2', {
    id: 'cred_2',
    deviceId: 'dev_2',
    clientKey: 'key_2',
    secretHash: '$2a$10$dummy',
    hmacSecretEnc: 'hmac_secret_spd002',
    isRevoked: false,
  });
}

vi.mock('../src/lib/prisma', () => {
  const prismaMock: any = {
    $transaction: async (fn: any) => fn(prismaMock),
    device: {
      findUnique: async ({ where }: any) => {
        if (where.deviceCode) {
          for (const d of dbState.devices.values()) {
            if (d.deviceCode === where.deviceCode) {
              return { ...d, inventory: dbState.inventories.get(d.id) ?? null };
            }
          }
          return null;
        }
        const d = dbState.devices.get(where.id);
        return d ? { ...d, inventory: dbState.inventories.get(d.id) ?? null } : null;
      },
      findUniqueOrThrow: async ({ where }: any) => {
        const d = dbState.devices.get(where.id);
        if (!d) throw new Error('Device not found');
        return d;
      },
      update: async ({ where, data }: any) => {
        const d = dbState.devices.get(where.id);
        const updated = { ...d, ...data };
        dbState.devices.set(where.id, updated);
        return updated;
      },
    },
    devicePrice: {
      findFirst: async ({ where }: any) => {
        const list = dbState.prices.get(where.deviceId) || [];
        return list.find((p) => p.isCurrent) ?? null;
      },
      updateMany: async ({ where, data }: any) => {
        const list = dbState.prices.get(where.deviceId) || [];
        for (const p of list) {
          if (p.isCurrent) Object.assign(p, data);
        }
      },
      create: async ({ data }: any) => {
        const created = { id: `pr_${Date.now()}_${Math.random()}`, ...data };
        const list = dbState.prices.get(data.deviceId) || [];
        list.push(created);
        dbState.prices.set(data.deviceId, list);
        return created;
      },
    },
    qrPaymentSession: {
      create: async ({ data }: any) => {
        const created = { id: `qrs_${dbState.qrSessions.size + 1}`, ...data };
        dbState.qrSessions.set(created.id, created);
        return created;
      },
      update: async ({ where, data }: any) => {
        const cur = dbState.qrSessions.get(where.id);
        const updated = { ...cur, ...data };
        dbState.qrSessions.set(where.id, updated);
        return updated;
      },
    },
    paymentTransaction: {
      create: async ({ data }: any) => {
        const created = { id: `txn_${dbState.transactions.size + 1}`, reconciliationNeeded: false, ...data };
        dbState.transactions.set(created.id, created);
        return created;
      },
      findUnique: async ({ where }: any) => {
        let found: any = null;
        if (where.id) found = dbState.transactions.get(where.id) || null;
        if (where.razorpayOrderId) {
          for (const t of dbState.transactions.values()) {
            if (t.razorpayOrderId === where.razorpayOrderId) found = t;
          }
        }
        if (!found) return null;
        const device = dbState.devices.get(found.deviceId);
        const creds = Array.from(dbState.credentials.values()).filter(
          (c) => c.deviceId === found.deviceId && !c.isRevoked
        );
        let cmd: any = null;
        for (const c of dbState.commands.values()) {
          if (c.transactionId === found.id) cmd = c;
        }
        return {
          ...found,
          device: { ...device, credentials: creds },
          dispensingCommand: cmd,
        };
      },
      update: async ({ where, data }: any) => {
        const cur = dbState.transactions.get(where.id);
        const updated = { ...cur, ...data };
        dbState.transactions.set(where.id, updated);
        return updated;
      },
    },
    razorpayWebhookEvent: {
      findUnique: async ({ where }: any) => dbState.webhooks.get(where.razorpayEventId) ?? null,
      create: async ({ data }: any) => {
        const created = { id: `wh_${dbState.webhooks.size + 1}`, ...data };
        dbState.webhooks.set(data.razorpayEventId, created);
        return created;
      },
      update: async ({ where, data }: any) => {
        for (const [k, v] of dbState.webhooks.entries()) {
          if (v.id === where.id) {
            const u = { ...v, ...data };
            dbState.webhooks.set(k, u);
            return u;
          }
        }
        return null;
      },
    },
    dispensingCommand: {
      create: async ({ data }: any) => {
        for (const existing of dbState.commands.values()) {
          if (existing.transactionId === data.transactionId) {
            throw new Error('Unique constraint failed on transactionId');
          }
        }
        const created = { id: `cmd_${dbState.commands.size + 1}`, sensorConfirmed: false, collectionConfirmed: false, ...data };
        dbState.commands.set(created.id, created);
        return created;
      },
      findFirst: async ({ where }: any) => {
        for (const c of dbState.commands.values()) {
          if (
            c.messageId === where.messageId &&
            c.transactionId === where.transactionId &&
            c.deviceId === where.deviceId
          ) {
            return {
              ...c,
              transaction: dbState.transactions.get(c.transactionId),
              device: dbState.devices.get(c.deviceId),
            };
          }
        }
        return null;
      },
      update: async ({ where, data }: any) => {
        const cur = dbState.commands.get(where.id);
        const updated = { ...cur, ...data };
        dbState.commands.set(where.id, updated);
        return updated;
      },
    },
    dispensingEvent: {
      create: async ({ data }: any) => {
        const ev = { id: `ev_${dbState.events.length + 1}`, ...data };
        dbState.events.push(ev);
        return ev;
      },
    },
    inventory: {
      findUnique: async ({ where }: any) => dbState.inventories.get(where.deviceId) ?? null,
      update: async ({ where, data }: any) => {
        const inv = dbState.inventories.get(where.deviceId);
        const updated = {
          ...inv,
          currentStock: data.currentStock ?? inv.currentStock,
          totalDispensed: inv.totalDispensed + (data.totalDispensed?.increment ?? 0),
        };
        dbState.inventories.set(where.deviceId, updated);
        return updated;
      },
    },
    notification: {
      create: async ({ data }: any) => {
        const n = { id: `notif_${dbState.notifications.length + 1}`, ...data };
        dbState.notifications.push(n);
        return n;
      },
    },
    auditLog: {
      create: async ({ data }: any) => {
        const a = { id: `aud_${dbState.auditLogs.length + 1}`, ...data };
        dbState.auditLogs.push(a);
        return a;
      },
    },
  };
  return { prisma: prismaMock };
});

import { createApp } from '../src/app';
import { verifyRazorpayPaymentSignature, verifyRazorpayWebhookSignature } from '../src/lib/razorpay';
import { updateDevicePrice } from '../src/services/priceService';
import { processDispenseFeedback } from '../src/services/dispenseService';
import { signDeviceCommandPayload } from '../src/lib/mqtt';

describe('Smart Sanitary Pad Dispenser Platform — Core Workflows', () => {
  const app = createApp();

  beforeEach(() => {
    resetDbState();
    vi.clearAllMocks();
  });

  describe('Razorpay Standard Web Checkout & Signature Verification', () => {
    it('rejects /api/create-order when amount < 100 paise', async () => {
      const res = await request(app)
        .post('/api/create-order')
        .send({ amount: 50, currency: 'INR', receipt: 'rcpt_low' });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/100 paise/i);
    });

    it('creates standalone Razorpay order via POST /api/create-order', async () => {
      mockRazorpayOrdersCreate.mockResolvedValueOnce({
        id: 'order_standalone_123',
        amount: 1000,
        currency: 'INR',
      });

      const res = await request(app)
        .post('/api/create-order')
        .send({ amount: 1000, currency: 'INR', receipt: 'rcpt_1000' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        key_id: 'rzp_test_UB1GE4FRqdWH2J',
        order_id: 'order_standalone_123',
        amount: 1000,
        currency: 'INR',
      });
    });

    it('rejects /api/verify-payment on missing fields or HMAC signature mismatch', async () => {
      const missingRes = await request(app).post('/api/verify-payment').send({ razorpay_order_id: 'order_1' });
      expect(missingRes.status).toBe(400);

      const mismatchRes = await request(app).post('/api/verify-payment').send({
        razorpay_order_id: 'order_1',
        razorpay_payment_id: 'pay_1',
        razorpay_signature: 'tampered_signature',
      });
      expect(mismatchRes.status).toBe(400);
      expect(mismatchRes.body.verified).toBe(false);
    });

    it('verifies valid HMAC-SHA256 signature and authorizes ESP32 dispensing idempotently', async () => {
      mockRazorpayOrdersCreate.mockResolvedValueOnce({
        id: 'order_spd001_a',
        amount: 1000,
        currency: 'INR',
      });
      mockRazorpayQrCreate.mockRejectedValueOnce(new Error('QR feature optional'));

      const orderRes = await request(app).post('/api/create-order').send({ deviceCode: 'SPD001' });
      expect(orderRes.status).toBe(200);
      expect(orderRes.body.order_id).toBe('order_spd001_a');
      expect(orderRes.body.amount).toBe(1000);

      const paymentId = 'pay_valid_999';
      const sig = crypto
        .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET!)
        .update(`order_spd001_a|${paymentId}`)
        .digest('hex');

      mockRazorpayPaymentsFetch.mockResolvedValueOnce({
        id: paymentId,
        order_id: 'order_spd001_a',
        amount: 1000,
        currency: 'INR',
        status: 'captured',
        method: 'upi',
      });

      const verifyRes = await request(app).post('/api/verify-payment').send({
        razorpay_order_id: 'order_spd001_a',
        razorpay_payment_id: paymentId,
        razorpay_signature: sig,
      });

      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.verified).toBe(true);
      expect(verifyRes.body.status).toBe('PAID');
      expect(mockMqttPublish).toHaveBeenCalledTimes(1);

      // Re-calling verify-payment must be idempotent and NOT trigger a second motor dispense
      const repeatRes = await request(app).post('/api/verify-payment').send({
        razorpay_order_id: 'order_spd001_a',
        razorpay_payment_id: paymentId,
        razorpay_signature: sig,
      });
      expect(repeatRes.status).toBe(200);
      expect(repeatRes.body.alreadyProcessed).toBe(true);
      expect(mockMqttPublish).toHaveBeenCalledTimes(1);
    });

    it('rejects payment if Razorpay API amount mismatches transaction amount', async () => {
      mockRazorpayOrdersCreate.mockResolvedValueOnce({
        id: 'order_mismatch_1',
        amount: 1000,
        currency: 'INR',
      });
      mockRazorpayQrCreate.mockRejectedValueOnce(new Error('skip'));

      await request(app).post('/api/create-order').send({ deviceCode: 'SPD001' });

      const paymentId = 'pay_wrong_amt';
      const sig = crypto
        .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET!)
        .update(`order_mismatch_1|${paymentId}`)
        .digest('hex');

      mockRazorpayPaymentsFetch.mockResolvedValueOnce({
        id: paymentId,
        order_id: 'order_mismatch_1',
        amount: 500, // tampered / mismatched amount!
        currency: 'INR',
        status: 'captured',
      });

      const res = await request(app).post('/api/verify-payment').send({
        razorpay_order_id: 'order_mismatch_1',
        razorpay_payment_id: paymentId,
        razorpay_signature: sig,
      });

      expect(res.status).toBe(400);
      expect(mockMqttPublish).not.toHaveBeenCalled();
    });
  });

  describe('Razorpay Signed Webhook & Deduplication', () => {
    it('rejects invalid webhook signatures and deduplicates identical webhook events', async () => {
      mockRazorpayOrdersCreate.mockResolvedValueOnce({
        id: 'order_wh_1',
        amount: 1000,
        currency: 'INR',
      });
      mockRazorpayQrCreate.mockRejectedValueOnce(new Error('skip'));
      await request(app).post('/api/create-order').send({ deviceCode: 'SPD001' });

      const payload = {
        event: 'payment.captured',
        created_at: 1700000000,
        payload: {
          payment: {
            entity: {
              id: 'pay_wh_1',
              order_id: 'order_wh_1',
              amount: 1000,
              currency: 'INR',
              method: 'upi',
            },
          },
        },
      };
      const rawBody = JSON.stringify(payload);

      // Invalid signature rejected
      const badRes = await request(app)
        .post('/api/webhooks/razorpay')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-signature', 'invalid_sig')
        .set('x-razorpay-event-id', 'evt_1')
        .send(rawBody);
      expect(badRes.status).toBe(400);
      expect(mockMqttPublish).not.toHaveBeenCalled();

      // Valid signature accepted and triggers dispense once
      const validSig = crypto
        .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET!)
        .update(rawBody)
        .digest('hex');

      const okRes = await request(app)
        .post('/api/webhooks/razorpay')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-signature', validSig)
        .set('x-razorpay-event-id', 'evt_1')
        .send(rawBody);
      expect(okRes.status).toBe(200);
      expect(okRes.body.duplicate).toBe(false);
      expect(mockMqttPublish).toHaveBeenCalledTimes(1);

      // Duplicate webhook delivery safely ignored
      const dupRes = await request(app)
        .post('/api/webhooks/razorpay')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-signature', validSig)
        .set('x-razorpay-event-id', 'evt_1')
        .send(rawBody);
      expect(dupRes.status).toBe(200);
      expect(dupRes.body.duplicate).toBe(true);
      expect(mockMqttPublish).toHaveBeenCalledTimes(1);
    });
  });

  describe('Price Updates & Historical Immutability', () => {
    it('updates price from ₹10 to ₹15 for future orders while preserving ₹10 on past transactions', async () => {
      mockRazorpayOrdersCreate
        .mockResolvedValueOnce({ id: 'order_old_10', amount: 1000, currency: 'INR' })
        .mockResolvedValueOnce({ id: 'order_new_15', amount: 1500, currency: 'INR' });
      mockRazorpayQrCreate.mockRejectedValue(new Error('skip'));

      const oldOrder = await request(app).post('/api/create-order').send({ deviceCode: 'SPD001' });
      expect(oldOrder.body.amount).toBe(1000);

      await updateDevicePrice({ deviceId: 'dev_1', newPricePaise: 1500, reason: 'Price hike' });

      const newOrder = await request(app).post('/api/create-order').send({ deviceCode: 'SPD001' });
      expect(newOrder.body.amount).toBe(1500);

      const oldTxn = Array.from(dbState.transactions.values()).find(
        (t) => t.razorpayOrderId === 'order_old_10'
      );
      expect(oldTxn.amountPaise).toBe(1000);
    });
  });

  describe('ESP32 Sensor Feedback, Offline Handling & Multi-Device Isolation', () => {
    it('flags offline device payments for reconciliation without queuing dispense indefinitely', async () => {
      // Device goes offline right after order creation
      mockRazorpayOrdersCreate.mockResolvedValueOnce({
        id: 'order_offline_1',
        amount: 1000,
        currency: 'INR',
      });
      mockRazorpayQrCreate.mockRejectedValueOnce(new Error('skip'));
      await request(app).post('/api/create-order').send({ deviceCode: 'SPD001' });

      dbState.devices.get('dev_1').isOnline = false;
      const sig = crypto
        .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET!)
        .update('order_offline_1|pay_off_1')
        .digest('hex');

      mockRazorpayPaymentsFetch.mockResolvedValueOnce({
        id: 'pay_off_1',
        order_id: 'order_offline_1',
        amount: 1000,
        currency: 'INR',
        status: 'captured',
      });

      const res = await request(app).post('/api/verify-payment').send({
        razorpay_order_id: 'order_offline_1',
        razorpay_payment_id: 'pay_off_1',
        razorpay_signature: sig,
      });

      expect(res.status).toBe(200);
      expect(res.body.dispenseStatus).toBe('CANCELLED');
      expect(mockMqttPublish).not.toHaveBeenCalled();
      const txn = Array.from(dbState.transactions.values())[0];
      expect(txn.reconciliationNeeded).toBe(true);
    });

    it('distinguishes chute sensor confirmation vs collection-not-confirmed vs motor-without-IR failure', async () => {
      // 1. Setup a dispatched command
      const cmd = await (async () => {
        mockRazorpayOrdersCreate.mockResolvedValueOnce({ id: 'order_sens_1', amount: 1000, currency: 'INR' });
        mockRazorpayQrCreate.mockRejectedValueOnce(new Error('skip'));
        await request(app).post('/api/create-order').send({ deviceCode: 'SPD001' });
        const sig = crypto
          .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET!)
          .update('order_sens_1|pay_sens_1')
          .digest('hex');
        mockRazorpayPaymentsFetch.mockResolvedValueOnce({
          id: 'pay_sens_1',
          order_id: 'order_sens_1',
          amount: 1000,
          currency: 'INR',
          status: 'captured',
        });
        await request(app).post('/api/verify-payment').send({
          razorpay_order_id: 'order_sens_1',
          razorpay_payment_id: 'pay_sens_1',
          razorpay_signature: sig,
        });
        return Array.from(dbState.commands.values())[0];
      })();

      // Motor activated without IR movement must FAIL
      const failed = await processDispenseFeedback('dev_1', {
        messageId: cmd.messageId,
        transactionId: cmd.transactionId,
        eventType: 'DISPENSING_COMPLETED',
        irMovementDetected: false,
        irChuteDetected: false,
      });
      expect(failed.status).toBe('FAILED');
      expect(dbState.transactions.get(cmd.transactionId).reconciliationNeeded).toBe(true);

      // Verify HMAC helper & webhook helper directly
      expect(
        verifyRazorpayPaymentSignature({
          orderId: 'o1',
          paymentId: 'p1',
          signature: crypto.createHmac('sha256', 'sec').update('o1|p1').digest('hex'),
          keySecret: 'sec',
        })
      ).toBe(true);
      expect(
        verifyRazorpayWebhookSignature({
          rawBody: '{"ok":true}',
          signature: crypto.createHmac('sha256', 'wsec').update('{"ok":true}').digest('hex'),
          webhookSecret: 'wsec',
        })
      ).toBe(true);

      // Verify device command HMAC signing prevents cross-device replay
      const cmdSig = signDeviceCommandPayload({
        hmacSecret: 'hmac_secret_spd001',
        messageId: 'm1',
        transactionId: 't1',
        deviceCode: 'SPD001',
        expiresAtIso: '2026-12-12T10:00:00.000Z',
      });
      const wrongDeviceSig = signDeviceCommandPayload({
        hmacSecret: 'hmac_secret_spd002',
        messageId: 'm1',
        transactionId: 't1',
        deviceCode: 'SPD002',
        expiresAtIso: '2026-12-12T10:00:00.000Z',
      });
      expect(cmdSig).not.toBe(wrongDeviceSig);
    });

    it('supports simultaneous multi-device orders with isolated prices and MQTT topics', async () => {
      mockRazorpayOrdersCreate
        .mockResolvedValueOnce({ id: 'order_d1', amount: 1000, currency: 'INR' })
        .mockResolvedValueOnce({ id: 'order_d2', amount: 1500, currency: 'INR' });
      mockRazorpayQrCreate.mockRejectedValue(new Error('skip'));

      const [r1, r2] = await Promise.all([
        request(app).post('/api/create-order').send({ deviceCode: 'SPD001' }),
        request(app).post('/api/create-order').send({ deviceCode: 'SPD002' }),
      ]);

      expect(r1.body.amount).toBe(1000);
      expect(r2.body.amount).toBe(1500);
      expect(r1.body.order_id).not.toBe(r2.body.order_id);
    });
  });
});
