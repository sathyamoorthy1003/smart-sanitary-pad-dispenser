import { Server as HttpServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { logger } from './logger';

let io: SocketIOServer | null = null;

export function initWebSocket(httpServer: HttpServer): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    cors: {
      origin: env.FRONTEND_URL.split(',').map((s) => s.trim()),
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  io.on('connection', (socket) => {
    const token = socket.handshake.auth?.token as string | undefined;
    const sessionId = socket.handshake.query?.sessionId as string | undefined;

    if (token) {
      try {
        const decoded = jwt.verify(token, env.JWT_SECRET) as { sub: string; role: string };
        socket.join('admins');
        socket.data.userId = decoded.sub;
        socket.data.role = decoded.role;
      } catch {
        // Invalid admin token; do not join admin broadcast room
      }
    }

    if (sessionId) {
      socket.join(`session:${sessionId}`);
    }

    socket.on('subscribe:session', (sid: string) => {
      if (typeof sid === 'string' && sid.length > 0 && sid.length < 128) {
        socket.join(`session:${sid}`);
      }
    });

    socket.on('subscribe:order', (orderId: string) => {
      if (typeof orderId === 'string' && orderId.length > 0 && orderId.length < 128) {
        socket.join(`order:${orderId}`);
      }
    });
  });

  logger.info('WebSocket server initialized');
  return io;
}

export function emitAdminEvent(event: string, payload: unknown) {
  if (io) {
    io.to('admins').emit(event, payload);
  }
}

export function emitCustomerEvent(roomKey: string, event: string, payload: unknown) {
  if (io) {
    io.to(roomKey).emit(event, payload);
  }
}
