import { io, Socket } from 'socket.io-client';
import { getAuthToken, WS_BASE_URL } from './api';

export function createAdminSocket(): Socket {
  const token = getAuthToken();
  return io(WS_BASE_URL, {
    auth: token ? { token } : undefined,
    transports: ['websocket', 'polling'],
  });
}

export function createCustomerSocket(sessionId?: string): Socket {
  return io(WS_BASE_URL, {
    query: sessionId ? { sessionId } : undefined,
    transports: ['websocket', 'polling'],
  });
}
