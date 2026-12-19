import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import type { Server, Socket } from 'socket.io';
import { AuthService } from '../auth/auth.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { registerRealtimeInvalidationListener } from './realtime-invalidation.js';

export interface RealtimeEvent { workspaceId: string; projectId: string; taskId?: string; commentId?: string; }

@Injectable()
export class RealtimeEventService {
  private server: Server | undefined;
  private readonly sockets = new Map<string, Socket>();
  private readonly queues = new Map<string, Promise<void>>();
  private readonly authorizationVersions = new Map<string, number>();

  constructor(private readonly auth: AuthService, private readonly prisma: PrismaService) {
    registerRealtimeInvalidationListener({ session: (id) => { void this.invalidateSession(id); }, membership: (workspaceId, userId) => { void this.invalidateMembership(workspaceId, userId); } });
  }

  attach(server: Server): void { this.server = server; }
  register(client: Socket): void { this.sockets.set(client.id, client); }
  unregister(client: Socket): void { this.sockets.delete(client.id); this.queues.delete(client.id); this.authorizationVersions.delete(client.id); }

  publish(event: string, payload: RealtimeEvent): void {
    const room = this.room(payload.workspaceId, payload.projectId);
    for (const client of this.sockets.values()) if (client.rooms.has(room)) {
      const version = this.authorizationVersions.get(client.id) ?? 0;
      this.enqueue(client, async () => {
      const access = await this.authorize(client, payload.workspaceId, payload.projectId);
      if (version !== (this.authorizationVersions.get(client.id) ?? 0)) return;
      if (access === 'authorized') client.emit(event, payload);
      else await this.removeUnauthorized(client, room, access === 'invalid');
      });
    }
  }

  publishNotificationInvalidation(userId: string): void {
    for (const client of this.sockets.values()) if (client.data.auth?.user?.id === userId) {
      this.enqueue(client, async () => {
        const context = await this.context(client);
        if (!context || context.user.id !== userId) { client.disconnect(true); return; }
        client.data.auth = context;
        client.emit('notification.invalidate');
      });
    }
  }

  room(workspaceId: string, projectId: string): string { return `workspace:${workspaceId}:project:${projectId}`; }

  private enqueue(client: Socket, operation: () => Promise<void>): void {
    const previous = this.queues.get(client.id) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(operation).catch(() => { void this.removeUnauthorized(client, undefined, true); });
    this.queues.set(client.id, current.finally(() => { if (this.queues.get(client.id) === current) this.queues.delete(client.id); }));
  }

  private async authorize(client: Socket, workspaceId: string, projectId: string): Promise<'authorized' | 'invalid' | 'forbidden'> {
    const context = await this.context(client);
    if (!context) return 'invalid';
    const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: context.user.id } } });
    if (!membership) return 'forbidden';
    const project = await this.prisma.project.findFirst({ where: { id: projectId, workspaceId }, select: { id: true } });
    if (!project) return 'forbidden';
    client.data.auth = context;
    return 'authorized';
  }

  private async removeUnauthorized(client: Socket, room?: string, disconnect = false): Promise<void> {
    if (room) await client.leave(room);
    if (disconnect) client.disconnect(true); else client.emit('project.access_revoked');
  }

  private async invalidateSession(sessionId: string): Promise<void> {
    for (const client of this.sockets.values()) if (client.data.auth?.sessionId === sessionId) {
      this.bump(client);
      this.enqueue(client, async () => { client.disconnect(true); });
    }
  }

  private async invalidateMembership(workspaceId: string, userId: string): Promise<void> {
    for (const client of this.sockets.values()) {
      const room = client.data.projectRoom as string | undefined;
      if (client.data.auth?.user?.id === userId && room?.startsWith(`workspace:${workspaceId}:`)) {
        this.bump(client);
        this.enqueue(client, async () => { await this.removeUnauthorized(client, room); delete client.data.projectRoom; });
      }
    }
  }

  private bump(client: Socket): void { this.authorizationVersions.set(client.id, (this.authorizationVersions.get(client.id) ?? 0) + 1); }

  private async context(client: Socket) {
    const cookieHeader = client.handshake.headers.cookie;
    return this.auth.getContext({ headers: { cookie: typeof cookieHeader === 'string' ? cookieHeader : undefined } } as Request);
  }
}
