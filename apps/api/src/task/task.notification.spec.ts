import { describe, expect, it, vi } from 'vitest';
import { TaskPriority, TaskStatus, WorkspaceRole } from '../../generated/prisma/client.js';
import type { AuthenticatedContext } from '../auth/auth.service.js';
import type { NotificationService } from '../notification/notification.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { RealtimeEventService } from '../realtime/realtime-event.service.js';
import { TaskService } from './task.service.js';

const context = { sessionId: 'session', user: { id: 'owner', email: 'owner@example.com', displayName: 'Owner' } } as AuthenticatedContext;
const task = { id: 'task', projectId: 'project', creatorId: 'owner', title: 'Prepare release', description: null, status: TaskStatus.TODO, priority: TaskPriority.MEDIUM, dueDate: null, position: 0, createdAt: new Date(), updatedAt: new Date(), creator: null, assignee: null };

function fixture() {
  const tx = { task: { aggregate: vi.fn().mockResolvedValue({ _max: { position: null } }), create: vi.fn().mockResolvedValue(task), update: vi.fn().mockResolvedValue({ id: task.id }), findFirst: vi.fn(), findUniqueOrThrow: vi.fn() }, notification: { create: vi.fn().mockResolvedValue({ id: 'notification' }) } };
  const prisma = { workspaceMembership: { findUnique: vi.fn().mockResolvedValue({ role: WorkspaceRole.OWNER }) }, project: { findFirst: vi.fn().mockResolvedValue({ archivedAt: null }) }, task: { findFirst: vi.fn(), update: vi.fn() }, $transaction: vi.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)) } as unknown as PrismaService;
  const notifications = { createInTransaction: vi.fn().mockResolvedValue({ id: 'notification' }), publishCreated: vi.fn() } as unknown as NotificationService;
  const events = { publish: vi.fn() } as unknown as RealtimeEventService;
  return { service: new TaskService(prisma, events, notifications), prisma, tx, notifications };
}

describe('TaskService assignment notifications', () => {
  it('persists a notification for another user assigned during task creation', async () => {
    const { service, tx, notifications } = fixture();
    await service.create(context, 'workspace', 'project', { title: task.title, description: null, status: TaskStatus.TODO, priority: TaskPriority.MEDIUM, assigneeId: 'member', dueDate: null });
    expect(notifications.createInTransaction).toHaveBeenCalledWith(tx, expect.objectContaining({ recipientId: 'member', type: 'TASK_ASSIGNED', workspaceId: 'workspace', projectId: 'project', taskId: 'task' }));
    expect(notifications.publishCreated).toHaveBeenCalledWith({ recipientId: 'member' });
  });

  it('persists a notification when an existing unassigned task is assigned', async () => {
    const { service, prisma, tx, notifications } = fixture();
    (prisma.task.findFirst as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ creatorId: 'owner', assigneeId: null, status: TaskStatus.TODO, dueDate: null }).mockResolvedValueOnce(task);
    await service.update(context, 'workspace', 'project', 'task', { assigneeId: 'member' });
    expect(notifications.createInTransaction).toHaveBeenCalledWith(tx, expect.objectContaining({ recipientId: 'member', type: 'TASK_ASSIGNED', taskId: 'task' }));
    expect(notifications.publishCreated).toHaveBeenCalledWith({ recipientId: 'member' });
  });
});
