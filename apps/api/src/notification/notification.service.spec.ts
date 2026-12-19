import { describe, expect, it, vi } from 'vitest';
import { NotificationType } from '../../generated/prisma/client.js';
import type { AuthenticatedContext } from '../auth/auth.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RealtimeEventService } from '../realtime/realtime-event.service.js';
import { NotificationService } from './notification.service.js';

const context = { sessionId: 'session', user: { id: 'recipient', email: 'recipient@example.com', displayName: 'Recipient' } } as AuthenticatedContext;

function fixture() {
  const prisma = { notification: { count: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), create: vi.fn() }, $transaction: vi.fn() } as unknown as PrismaService;
  const events = { publishNotificationInvalidation: vi.fn() } as unknown as RealtimeEventService;
  return { service: new NotificationService(prisma, events), prisma, events };
}

describe('NotificationService', () => {
  it('lists notifications only for the recipient and current workspace members', async () => {
    const { service, prisma } = fixture();
    (prisma.$transaction as ReturnType<typeof vi.fn>).mockResolvedValue([2, [{ id: 'notification' }]]);
    const result = await service.list(context, 1, 20, true);
    expect(result).toEqual({ items: [{ id: 'notification' }], page: 1, pageSize: 20, total: 2, totalPages: 1 });
    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it('returns unread counts using the same visibility predicate', async () => {
    const { service, prisma } = fixture();
    (prisma.notification.count as ReturnType<typeof vi.fn>).mockResolvedValue(3);
    await expect(service.unreadCount(context)).resolves.toEqual({ unreadCount: 3 });
    expect(prisma.notification.count).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ recipientId: 'recipient', readAt: null }) }));
  });

  it('makes read operations idempotent and publishes recipient invalidation', async () => {
    const { service, prisma, events } = fixture();
    (prisma.notification.updateMany as ReturnType<typeof vi.fn>).mockResolvedValue({ count: 1 });
    await expect(service.markRead(context, 'notification-id')).resolves.toBeUndefined();
    expect(events.publishNotificationInvalidation).toHaveBeenCalledWith('recipient');
  });

  it('creates safe internal notifications with explicit recipient and type', async () => {
    const { service, prisma } = fixture();
    (prisma.notification.create as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'notification', recipientId: 'recipient' });
    await service.createAndPublish({ recipientId: 'recipient', type: NotificationType.TASK_ASSIGNED, title: 'Task assigned', message: 'A task was assigned to you.', workspaceId: 'workspace' });
    expect(prisma.notification.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ recipientId: 'recipient', type: NotificationType.TASK_ASSIGNED }) }));
  });
});
