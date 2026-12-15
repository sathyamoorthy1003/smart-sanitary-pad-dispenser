import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import { env } from './config/env';
import { generalApiLimiter } from './middleware/rateLimit';
import authRoutes from './routes/auth.routes';
import checkoutRoutes from './routes/checkout.routes';
import webhookRoutes from './routes/webhook.routes';
import esp32Routes from './routes/esp32.routes';
import deviceRoutes from './routes/device.routes';
import transactionRoutes from './routes/transaction.routes';
import analyticsRoutes from './routes/analytics.routes';
import reportRoutes from './routes/report.routes';
import notificationRoutes from './routes/notification.routes';
import userRoutes from './routes/user.routes';
import settingsRoutes from './routes/settings.routes';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: env.FRONTEND_URL.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(compression());
  app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));
  app.use('/api', generalApiLimiter);

  // Healthcheck
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'spd-backend', timestamp: new Date().toISOString() });
  });

  // Mount webhooks BEFORE express.json() to preserve raw request body for HMAC signature verification
  app.use('/api/webhooks', webhookRoutes);

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Auth & Public Checkout / Razorpay Standard Web Checkout
  app.use('/api/auth', authRoutes);
  app.use('/api', checkoutRoutes);

  // ESP32 Authenticated HTTPS Endpoints
  app.use('/api/esp32', esp32Routes);

  // Admin Dashboard APIs
  app.use('/api', deviceRoutes);
  app.use('/api', transactionRoutes);
  app.use('/api/analytics', analyticsRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/settings', settingsRoutes);

  // 404 fallback
  app.use((_req, res) => {
    res.status(404).json({ error: 'Endpoint not found' });
  });

  // Global error handler
  app.use(
    (
      err: Error & { statusCode?: number; code?: string },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const msg = err.message || '';
      const isDbOffline =
        msg.includes("Can't reach database server") ||
        msg.includes('ECONNREFUSED') ||
        err.code === 'P1001';

      if (isDbOffline) {
        res.status(503).json({
          error: 'Database service unavailable. Please start PostgreSQL (or Docker Desktop) and run migrations.',
        });
        return;
      }

      const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
      res.status(status).json({ error: status >= 500 ? 'Internal server error' : msg });
    }
  );

  return app;
}
