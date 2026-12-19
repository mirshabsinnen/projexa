import { createServer } from 'node:http';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import { Server as SocketServer } from 'socket.io';
import { CollaborationGateway } from './collaboration.gateway.js';
import { RealtimeEventService } from './realtime-event.service.js';

describe('CollaborationGateway transport admission', () => {
  const workspaceId = '11111111-1111-4111-8111-111111111111';
  const projectId = '22222222-2222-4222-8222-222222222222';
  let httpServer: ReturnType<typeof createServer>;
  let socketServer: SocketServer;
  let client: ClientSocket | undefined;

  afterEach(async () => {
    client?.disconnect();
    void socketServer?.close();
    await new Promise<void>((resolve) => httpServer?.close(() => resolve()));
  });

  async function start() {
    const auth = { getContext: vi.fn(async (request: { headers: { cookie?: string } }) => request.headers.cookie?.includes('valid') ? { sessionId: 'session', user: { id: 'user', email: 'user@example.com', displayName: 'User' } } : null) } as never;
    const prisma = { workspaceMembership: { findUnique: vi.fn().mockResolvedValue({ role: 'MEMBER' }) }, project: { findFirst: vi.fn().mockResolvedValue({ id: projectId }) } } as never;
    const events = new RealtimeEventService(auth, prisma);
    const gateway = new CollaborationGateway(auth, prisma, events, { webOrigin: 'http://localhost:3000' } as never);
    httpServer = createServer(); socketServer = new SocketServer(httpServer, { cors: { origin: 'http://localhost:3000', credentials: true } });
    const namespace = socketServer.of('/collaboration');
    gateway.afterInit(namespace as never);
    namespace.on('connection', (socket) => {
      void gateway.handleConnection(socket);
      socket.on('project.subscribe', (body, acknowledgement) => { void gateway.subscribe(socket, body).then(acknowledgement); });
    });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    const address = httpServer.address();
    if (!address || typeof address === 'string') throw new Error('Test server did not start');
    return `http://127.0.0.1:${address.port}/collaboration`;
  }

  it('admits a valid session and authorized subscription over WebSocket', async () => {
    const url = await start();
    client = connect(url, { transports: ['websocket'], extraHeaders: { Origin: 'http://localhost:3000', Cookie: 'projexa_session=valid' } });
    await expect(new Promise<void>((resolve, reject) => { client?.once('connect', () => resolve()); client?.once('connect_error', reject); })).resolves.toBeUndefined();
    await expect(new Promise<{ ok?: boolean }>((resolve) => client?.timeout(1000).emit('project.subscribe', { workspaceId, projectId }, (_error: Error | null, response: { ok?: boolean }) => resolve(response)))).resolves.toEqual({ ok: true });
    client.disconnect();
    client.connect();
    await expect(new Promise<void>((resolve, reject) => { client?.once('connect', () => resolve()); client?.once('connect_error', reject); })).resolves.toBeUndefined();
    await expect(new Promise<{ ok?: boolean }>((resolve) => client?.timeout(1000).emit('project.subscribe', { workspaceId, projectId }, (_error: Error | null, response: { ok?: boolean }) => resolve(response)))).resolves.toEqual({ ok: true });
  });

  it('rejects missing-session and disallowed-origin transport connections', async () => {
    const url = await start();
    client = connect(url, { transports: ['websocket'], extraHeaders: { Origin: 'http://localhost:3000' } });
    await expect(new Promise<void>((resolve, reject) => { client?.once('connect', () => reject(new Error('connected without a session'))); client?.once('connect_error', () => resolve()); })).resolves.toBeUndefined();
    client.disconnect(); client = connect(url, { transports: ['websocket'], extraHeaders: { Origin: 'http://evil.example', Cookie: 'projexa_session=valid' } });
    await expect(new Promise<void>((resolve, reject) => { client?.once('connect', () => reject(new Error('connected from a disallowed origin'))); client?.once('connect_error', () => resolve()); })).resolves.toBeUndefined();
    client.disconnect(); client = connect(url, { transports: ['polling'], extraHeaders: { Origin: 'http://evil.example', Cookie: 'projexa_session=valid' } });
    await expect(new Promise<void>((resolve, reject) => { client?.once('connect', () => reject(new Error('connected from a disallowed polling origin'))); client?.once('connect_error', () => resolve()); })).resolves.toBeUndefined();
  });
});
