import { NextFunction, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/prisma';

export interface AuthenticatedDevice {
  id: string;
  deviceCode: string;
  credentialId: string;
  hmacSecretEnc: string | null;
}

declare global {
  namespace Express {
    interface Request {
      device?: AuthenticatedDevice;
    }
  }
}

/**
 * Authenticates an ESP32 dispenser using unique device headers:
 * - x-device-code (e.g. SPD001)
 * - x-device-key (clientKey)
 * - x-device-secret (raw credential secret)
 */
export async function authenticateDevice(req: Request, res: Response, next: NextFunction) {
  const deviceCode = req.headers['x-device-code'] as string | undefined;
  const clientKey = req.headers['x-device-key'] as string | undefined;
  const deviceSecret = req.headers['x-device-secret'] as string | undefined;

  if (!deviceCode || !clientKey || !deviceSecret) {
    res.status(401).json({ error: 'Missing device authentication headers' });
    return;
  }

  try {
    const credential = await prisma.deviceCredential.findUnique({
      where: { clientKey },
      include: { device: true },
    });

    if (!credential || credential.isRevoked) {
      res.status(401).json({ error: 'Device credential invalid or revoked' });
      return;
    }

    if (credential.device.deviceCode !== deviceCode || !credential.device.isActive) {
      res.status(403).json({ error: 'Device mismatch or deactivated' });
      return;
    }

    const secretMatches = await bcrypt.compare(deviceSecret, credential.secretHash);
    if (!secretMatches) {
      res.status(401).json({ error: 'Invalid device credentials' });
      return;
    }

    await prisma.deviceCredential.update({
      where: { id: credential.id },
      data: { lastUsedAt: new Date() },
    });

    req.device = {
      id: credential.device.id,
      deviceCode: credential.device.deviceCode,
      credentialId: credential.id,
      hmacSecretEnc: credential.hmacSecretEnc,
    };

    next();
  } catch {
    res.status(500).json({ error: 'Device authentication failed' });
  }
}
