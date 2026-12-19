import { CollaborationGateway } from './collaboration.gateway.js';
import { RealtimeEventService } from './realtime-event.service.js';
import { notifyWorkspaceMembershipRemoved } from './realtime-invalidation.js';
import type { Socket } from 'socket.io';
import type { AuthService } from '../auth/auth.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

describe('CollaborationGateway', () => {
  const config = { webOrigin: 'http://localhost:3000' } as never;
  const room = (workspaceId: string, projectId: string) => `workspace:${workspaceId}:project:${projectId}`;
  const events = { attach: vi.fn(), room } as never;
  const ids = { workspaceId: '11111111-1111-4111-8111-111111111111', projectId: '22222222-2222-4222-8222-222222222222' };

  it('rejects project subscriptions without a valid session', async () => {
    const auth = { getContext: vi.fn().mockResolvedValue(null) } as never;
    const gateway = new CollaborationGateway(auth as unknown as AuthService, {} as PrismaService, events as unknown as RealtimeEventService, config);
    const client = { handshake: { headers: {} }, join: vi.fn(), emit: vi.fn(), disconnect: vi.fn() } as unknown as Socket;
    await expect(gateway.subscribe(client, ids)).resolves.toEqual({ ok: false });
    expect(client.join).not.toHaveBeenCalled();
  });

  it('joins only a project accessible to the authenticated member', async () => {
    const auth = { getContext: vi.fn().mockResolvedValue({ sessionId: 'session', user: { id: 'user' } }) } as never;
    const prisma = { workspaceMembership: { findUnique: vi.fn().mockResolvedValue({ role: 'MEMBER' }) }, project: { findFirst: vi.fn().mockResolvedValue({ id: ids.projectId }) } } as never;
    const gateway = new CollaborationGateway(auth as unknown as AuthService, prisma as unknown as PrismaService, events as unknown as RealtimeEventService, config);
    const client = { handshake: { headers: {} }, join: vi.fn().mockResolvedValue(undefined), emit: vi.fn(), data: {} } as unknown as Socket;
    await expect(gateway.subscribe(client, ids)).resolves.toEqual({ ok: true });
    expect(client.join).toHaveBeenCalledWith(room(ids.workspaceId, ids.projectId));
  });

  it('rejects an invalid session during connection admission', async () => {
    const auth = { getContext: vi.fn().mockResolvedValue(null) } as never;
    const gateway = new CollaborationGateway(auth as unknown as AuthService, {} as PrismaService, events as unknown as RealtimeEventService, config);
    const client = { handshake: { headers: {} }, disconnect: vi.fn() } as unknown as Socket;
    await gateway.handleConnection(client);
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });

  it('does not grant an unauthorized project subscription', async () => {
    const auth = { getContext: vi.fn().mockResolvedValue({ sessionId: 'session', user: { id: 'user' } }) } as never;
    const prisma = { workspaceMembership: { findUnique: vi.fn().mockResolvedValue(null) } } as never;
    const gateway = new CollaborationGateway(auth as unknown as AuthService, prisma as unknown as PrismaService, events as unknown as RealtimeEventService, config);
    const client = { handshake: { headers: {} }, join: vi.fn(), emit: vi.fn(), disconnect: vi.fn(), data: {} } as unknown as Socket;
    await expect(gateway.subscribe(client, ids)).resolves.toEqual({ ok: false });
    expect(client.join).not.toHaveBeenCalled();
  });

  it('leaves the previous room when switching projects', async () => {
    const auth = { getContext: vi.fn().mockResolvedValue({ sessionId: 'session', user: { id: 'user' } }) } as never;
    const prisma = { workspaceMembership: { findUnique: vi.fn().mockResolvedValue({ role: 'MEMBER' }) }, project: { findFirst: vi.fn().mockResolvedValue({ id: ids.projectId }) } } as never;
    const gateway = new CollaborationGateway(auth as unknown as AuthService, prisma as unknown as PrismaService, events as unknown as RealtimeEventService, config);
    const previousRoom = room(ids.workspaceId, '33333333-3333-4333-8333-333333333333');
    const client = { handshake: { headers: {} }, join: vi.fn().mockResolvedValue(undefined), leave: vi.fn().mockResolvedValue(undefined), emit: vi.fn(), disconnect: vi.fn(), data: { projectRoom: previousRoom } } as unknown as Socket;
    await expect(gateway.subscribe(client, ids)).resolves.toEqual({ ok: true });
    expect(client.leave).toHaveBeenCalledWith(previousRoom);
    expect(client.data.projectRoom).toBe(room(ids.workspaceId, ids.projectId));
  });

  it('fails closed before emitting when a room member loses session validity', async () => {
    const auth = { getContext: vi.fn().mockResolvedValue(null) } as never;
    const prisma = {} as never;
    const service = new RealtimeEventService(auth as unknown as AuthService, prisma as unknown as PrismaService);
    const client = { id: 'socket', rooms: new Set([room(ids.workspaceId, ids.projectId)]), data: {}, emit: vi.fn(), disconnect: vi.fn(), leave: vi.fn().mockResolvedValue(undefined) } as unknown as Socket;
    service.register(client);
    service.publish('task.updated', ids);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(client.emit).not.toHaveBeenCalledWith('task.updated', ids);
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });

  it('removes a member immediately before a queued event can emit', async () => {
    const auth = { getContext: vi.fn().mockResolvedValue({ sessionId: 'session', user: { id: 'user' } }) } as never;
    const prisma = { workspaceMembership: { findUnique: vi.fn().mockResolvedValue({ role: 'MEMBER' }) }, project: { findFirst: vi.fn().mockResolvedValue({ id: ids.projectId }) } } as never;
    const service = new RealtimeEventService(auth as unknown as AuthService, prisma as unknown as PrismaService);
    const client = { id: 'membership-socket', rooms: new Set([room(ids.workspaceId, ids.projectId)]), data: { auth: { sessionId: 'session', user: { id: 'user' } }, projectRoom: room(ids.workspaceId, ids.projectId) }, emit: vi.fn(), disconnect: vi.fn(), leave: vi.fn().mockResolvedValue(undefined) } as unknown as Socket;
    service.register(client);
    notifyWorkspaceMembershipRemoved(ids.workspaceId, 'user');
    service.publish('task.updated', ids);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(client.emit).not.toHaveBeenCalledWith('task.updated', ids);
    expect(client.emit).toHaveBeenCalledWith('project.access_revoked');
  });

  it('drops an event when membership revocation wins while authorization is in flight', async () => {
    let release!: (context: unknown) => void;
    const auth = { getContext: vi.fn().mockReturnValue(new Promise((resolve) => { release = resolve; })) } as never;
    const prisma = { workspaceMembership: { findUnique: vi.fn().mockResolvedValue({ role: 'MEMBER' }) }, project: { findFirst: vi.fn().mockResolvedValue({ id: ids.projectId }) } } as never;
    const service = new RealtimeEventService(auth as unknown as AuthService, prisma as unknown as PrismaService);
    const client = { id: 'race-socket', rooms: new Set([room(ids.workspaceId, ids.projectId)]), data: { auth: { sessionId: 'session', user: { id: 'user' } }, projectRoom: room(ids.workspaceId, ids.projectId) }, emit: vi.fn(), disconnect: vi.fn(), leave: vi.fn().mockResolvedValue(undefined) } as unknown as Socket;
    service.register(client);
    service.publish('task.updated', ids);
    notifyWorkspaceMembershipRemoved(ids.workspaceId, 'user');
    release({ sessionId: 'session', user: { id: 'user' } });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(client.emit).not.toHaveBeenCalledWith('task.updated', ids);
  });
});
