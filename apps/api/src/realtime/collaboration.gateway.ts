import { Inject } from '@nestjs/common';
import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { OnGatewayConnection, OnGatewayDisconnect } from '@nestjs/websockets';
import type { Request } from 'express';
import type { Namespace, Server, Socket } from 'socket.io';
import { AUTH_CONFIG, type AuthConfig, isAllowedOrigin } from '../auth/auth.config.js';
import { AuthService, type AuthenticatedContext } from '../auth/auth.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeEventService } from './realtime-event.service.js';

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@WebSocketGateway({ namespace: '/collaboration', cors: { origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000', credentials: true } })
export class CollaborationGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() private server!: Server;
  private readonly timers = new Map<string, ReturnType<typeof setInterval>>();
  private readonly subscriptions = new Map<string, Promise<void>>();

  constructor(private readonly auth: AuthService, private readonly prisma: PrismaService, private readonly events: RealtimeEventService, @Inject(AUTH_CONFIG) private readonly config: AuthConfig) {}

  afterInit(server: Server): void {
    this.server = server;
    this.events.attach(server);
    const engine = 'engine' in server ? server.engine : (server as unknown as Namespace).server.engine;
    engine.opts.allowRequest = (request, callback) => {
      const origin = typeof request.headers.origin === 'string' ? request.headers.origin : undefined;
      if (!isAllowedOrigin(origin, this.config.webOrigin)) { callback('origin_not_allowed', false); return; }
      void this.auth.getContext({ headers: { cookie: typeof request.headers.cookie === 'string' ? request.headers.cookie : undefined } } as Request).then((context) => callback(null, Boolean(context))).catch(() => callback('authentication_failed', false));
    };
    server.use((socket, next) => {
      const origin = typeof socket.handshake.headers.origin === 'string' ? socket.handshake.headers.origin : undefined;
      void this.context(socket).then((context) => {
        if (!isAllowedOrigin(origin, this.config.webOrigin) || !context) { next(new Error('unauthorized')); return; }
        socket.data.auth = context;
        next();
      }).catch(() => next(new Error('unauthorized')));
    });
  }

  async handleConnection(client: Socket): Promise<void> {
    const context = await this.context(client);
    if (!context) { client.disconnect(true); return; }
    client.data.auth = context;
    this.events.register(client);
    this.timers.set(client.id, setInterval(() => void this.revalidate(client), 30_000));
  }

  handleDisconnect(client: Socket): void {
    const timer = this.timers.get(client.id);
    if (timer) clearInterval(timer);
    this.timers.delete(client.id);
    this.subscriptions.delete(client.id);
    this.events.unregister(client);
  }

  @SubscribeMessage('project.subscribe')
  subscribe(@ConnectedSocket() client: Socket, @MessageBody() body: unknown): Promise<{ ok: boolean }> {
    return this.serialized(client, async () => {
      const context = await this.context(client);
      if (!context) { client.disconnect(true); return { ok: false }; }
      const input = ids(body);
      if (!await this.canAccess(context, input.workspaceId, input.projectId)) return { ok: false };
      const nextRoom = this.events.room(input.workspaceId, input.projectId);
      const previousRoom = client.data.projectRoom as string | undefined;
      if (previousRoom && previousRoom !== nextRoom) await client.leave(previousRoom);
      await client.join(nextRoom);
      client.data.projectRoom = nextRoom;
      client.data.auth = context;
      client.emit('project.subscribed', input);
      return { ok: true };
    });
  }

  unsubscribe(@ConnectedSocket() client: Socket, @MessageBody() body: unknown): Promise<{ ok: boolean }> {
    return this.serialized(client, async () => {
      if (!await this.context(client)) return { ok: false };
      const input = ids(body); const room = this.events.room(input.workspaceId, input.projectId);
      await client.leave(room);
      if (client.data.projectRoom === room) delete client.data.projectRoom;
      return { ok: true };
    });
  }

  private async revalidate(client: Socket): Promise<void> {
    const context = await this.context(client);
    if (!context) { client.disconnect(true); return; }
    const room = client.data.projectRoom as string | undefined;
    if (!room) { client.data.auth = context; return; }
    const match = /^workspace:([^:]+):project:(.+)$/.exec(room);
    if (!match || !(await this.canAccess(context, match[1], match[2]))) { await client.leave(room); delete client.data.projectRoom; client.emit('project.access_revoked'); return; }
    client.data.auth = context;
  }

  private serialized<T>(client: Socket, operation: () => Promise<T>): Promise<T> {
    const previous = this.subscriptions.get(client.id) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(operation);
    this.subscriptions.set(client.id, current.then(() => undefined, () => undefined));
    return current;
  }

  private async context(client: Socket): Promise<AuthenticatedContext | null> { return this.auth.getContext({ headers: { cookie: typeof client.handshake.headers.cookie === 'string' ? client.handshake.headers.cookie : undefined } } as Request); }
  private async canAccess(context: AuthenticatedContext, workspaceId: string, projectId: string): Promise<boolean> { if (!idPattern.test(workspaceId) || !idPattern.test(projectId)) return false; const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: context.user.id } } }); if (!membership) return false; const project = await this.prisma.project.findFirst({ where: { id: projectId, workspaceId }, select: { id: true } }); return Boolean(project); }
}

function ids(value: unknown): { workspaceId: string; projectId: string } { if (!value || typeof value !== 'object') throw new Error('Invalid project subscription'); const input = value as Record<string, unknown>; if (typeof input.workspaceId !== 'string' || typeof input.projectId !== 'string' || !idPattern.test(input.workspaceId) || !idPattern.test(input.projectId)) throw new Error('Invalid project subscription'); return { workspaceId: input.workspaceId, projectId: input.projectId }; }
