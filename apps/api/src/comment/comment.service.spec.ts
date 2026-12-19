import { WorkspaceRole } from '../../generated/prisma/client.js';
import { CommentService } from './comment.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RealtimeEventService } from '../realtime/realtime-event.service.js';

describe('CommentService', () => {
  const context = { sessionId: 'session', user: { id: 'user', email: 'user@example.com', displayName: 'User' } } as never;
  const comment = { id: 'comment', taskId: 'task', authorId: 'user', body: 'Hello', createdAt: new Date(), updatedAt: new Date(), author: { id: 'user', email: 'user@example.com', displayName: 'User' } };

  function makeService(role: WorkspaceRole = WorkspaceRole.MEMBER) {
    const prisma = {
      workspaceMembership: { findUnique: vi.fn().mockResolvedValue({ role }) },
      project: { findFirst: vi.fn().mockResolvedValue({ archivedAt: null }) },
      task: { findFirst: vi.fn().mockResolvedValue({ id: 'task' }) },
      comment: { create: vi.fn().mockResolvedValue(comment), updateMany: vi.fn().mockResolvedValue({ count: 1 }), findUniqueOrThrow: vi.fn().mockResolvedValue(comment), deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
    } as unknown as PrismaService;
    const events = { publish: vi.fn() } as unknown as RealtimeEventService;
    return { service: new CommentService(prisma, events), prisma, events };
  }

  it('derives the author from the authenticated context and publishes after creation', async () => {
    const { service, prisma, events } = makeService();
    await expect(service.create(context, 'workspace', 'project', 'task', 'Hello')).resolves.toEqual(comment);
    expect(prisma.comment.create).toHaveBeenCalledWith(expect.objectContaining({ data: { taskId: 'task', authorId: 'user', body: 'Hello' } }));
    expect(events.publish).toHaveBeenCalledWith('comment.created', expect.objectContaining({ commentId: 'comment' }));
  });

  it('allows moderation deletion for owners and admins', async () => {
    const { service, prisma } = makeService(WorkspaceRole.ADMIN);
    await service.remove(context, 'workspace', 'project', 'task', 'comment');
    expect(prisma.comment.deleteMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'comment', taskId: 'task' } }));
  });

  it('does not publish a comment event for rejected or failed mutations', async () => {
    const { events } = makeService();
    const archivedPrisma = { workspaceMembership: { findUnique: vi.fn().mockResolvedValue({ role: WorkspaceRole.MEMBER }) }, project: { findFirst: vi.fn().mockResolvedValue({ archivedAt: new Date() }) } } as unknown as PrismaService;
    await expect(new CommentService(archivedPrisma, events).create(context, 'workspace', 'project', 'task', 'Hello')).rejects.toThrow();
    const failing = makeService();
    (Reflect.get(failing.prisma.comment, 'create') as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('rolled back'));
    await expect(failing.service.create(context, 'workspace', 'project', 'task', 'Hello')).rejects.toThrow('rolled back');
    expect(events.publish).not.toHaveBeenCalled();
    expect(failing.events.publish).not.toHaveBeenCalled();
  });
});
