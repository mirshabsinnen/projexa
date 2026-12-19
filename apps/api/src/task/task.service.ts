import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { NotificationType, Prisma, TaskPriority, TaskStatus, WorkspaceRole } from '../../generated/prisma/client.js';
import { Optional } from '@nestjs/common';
import type { AuthenticatedContext } from '../auth/auth.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeEventService } from '../realtime/realtime-event.service.js';
import { NotificationService } from '../notification/notification.service.js';
import type { NotificationInput } from '../notification/notification.service.js';

const safeUserSelect = { id: true, email: true, displayName: true } as const;
const taskSelect = { id: true, projectId: true, creatorId: true, title: true, description: true, status: true, priority: true, dueDate: true, position: true, createdAt: true, updatedAt: true, creator: { select: safeUserSelect }, assignee: { select: safeUserSelect } } as const;
const managerRoles: WorkspaceRole[] = [WorkspaceRole.OWNER, WorkspaceRole.ADMIN];
const notFound = () => new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found' });
const forbidden = () => new ForbiddenException({ code: 'FORBIDDEN', message: 'You do not have permission for this task operation' });

export interface TaskListQuery { search?: string; status?: TaskStatus; priority?: TaskPriority; assigneeId?: string; page: number; pageSize: number; sortBy: 'title' | 'createdAt' | 'updatedAt' | 'dueDate' | 'position'; sortOrder: 'asc' | 'desc'; }
export interface TaskInput { title?: string; description?: string | null; status?: TaskStatus; priority?: TaskPriority; assigneeId?: string | null; dueDate?: Date | null; }

@Injectable()
export class TaskService {
  constructor(private readonly prisma: PrismaService, private readonly events: RealtimeEventService, @Optional() private readonly notifications?: NotificationService) {}

  async create(context: AuthenticatedContext, workspaceId: string, projectId: string, input: { title: string; description: string | null; status: TaskStatus; priority: TaskPriority; assigneeId: string | null; dueDate: Date | null }) {
    const access = await this.projectAccess(context, workspaceId, projectId, true);
    await this.validateAssignment(workspaceId, input.assigneeId);
    if (access.role === WorkspaceRole.MEMBER && input.assigneeId && input.assigneeId !== context.user.id) throw forbidden();
    try {
      const task = await this.prisma.$transaction(async (tx) => {
        const last = await tx.task.aggregate({ where: { projectId, status: input.status }, _max: { position: true } });
        const created = await tx.task.create({ data: { projectId, creatorId: context.user.id, title: input.title, description: input.description, status: input.status, priority: input.priority, assigneeId: input.assigneeId, dueDate: input.dueDate, position: (last._max.position ?? -1) + 1 }, select: taskSelect });
        if (this.notifications && input.assigneeId && input.assigneeId !== context.user.id) await this.notifications.createInTransaction(tx, { recipientId: input.assigneeId, type: NotificationType.TASK_ASSIGNED, title: 'Task assigned', message: `${input.title} was assigned to you.`, workspaceId, projectId, taskId: created.id });
        return created;
      }, { isolationLevel: 'Serializable' });
      if (this.notifications && input.assigneeId && input.assigneeId !== context.user.id) this.notifications.publishCreated({ recipientId: input.assigneeId });
      this.events.publish('task.created', { workspaceId, projectId, taskId: task.id });
      return task;
    } catch (error) { this.rethrowConflict(error, 'Task could not be created'); }
  }

  async list(context: AuthenticatedContext, workspaceId: string, projectId: string, query: TaskListQuery) {
    await this.projectAccess(context, workspaceId, projectId, false);
    const where: Prisma.TaskWhereInput = { projectId, ...(query.status ? { status: query.status } : {}), ...(query.priority ? { priority: query.priority } : {}), ...(query.assigneeId ? { assigneeId: query.assigneeId } : {}), ...(query.search ? { OR: [{ title: { contains: query.search, mode: 'insensitive' } }, { description: { contains: query.search, mode: 'insensitive' } }] } : {}) };
    const orderBy: Prisma.TaskOrderByWithRelationInput[] = query.sortBy === 'position' ? [{ status: 'asc' }, { position: query.sortOrder }, { id: 'asc' }] : [{ [query.sortBy]: query.sortOrder }, { id: 'asc' }];
    const [total, items] = await this.prisma.$transaction([this.prisma.task.count({ where }), this.prisma.task.findMany({ where, select: taskSelect, orderBy, skip: (query.page - 1) * query.pageSize, take: query.pageSize })]);
    return { items, page: query.page, pageSize: query.pageSize, total, totalPages: Math.ceil(total / query.pageSize) };
  }

  async get(context: AuthenticatedContext, workspaceId: string, projectId: string, taskId: string) {
    await this.projectAccess(context, workspaceId, projectId, false);
    const task = await this.prisma.task.findFirst({ where: { id: taskId, projectId }, select: taskSelect });
    if (!task) throw notFound();
    return task;
  }

  async update(context: AuthenticatedContext, workspaceId: string, projectId: string, taskId: string, input: TaskInput) {
    const access = await this.projectAccess(context, workspaceId, projectId, true);
    const existing = await this.prisma.task.findFirst({ where: { id: taskId, projectId }, select: { creatorId: true, assigneeId: true, status: true, dueDate: true } });
    if (!existing) throw notFound();
    const selfAssigning = input.assigneeId === context.user.id && existing.assigneeId === null;
    if (access.role === WorkspaceRole.MEMBER) {
      if (existing.creatorId !== context.user.id && existing.assigneeId !== context.user.id && !selfAssigning) throw forbidden();
      if (input.assigneeId !== undefined && !selfAssigning) throw forbidden();
    } else if (input.assigneeId !== undefined) await this.validateAssignment(workspaceId, input.assigneeId);
    if (input.status !== undefined && input.status !== existing.status) {
      const patch = { ...input }; delete patch.status;
      return this.move(context, workspaceId, projectId, taskId, input.status, undefined, undefined, patch);
    }
    const notificationInputs = this.buildTaskNotifications(context, workspaceId, projectId, taskId, existing, input);
    if (this.notifications) {
      await this.prisma.$transaction(async (tx) => { await tx.task.update({ where: { id: taskId }, data: input, select: { id: true } }); for (const notification of notificationInputs) await this.notifications?.createInTransaction(tx, notification); });
      for (const notification of notificationInputs) this.notifications.publishCreated({ recipientId: notification.recipientId });
    } else await this.prisma.task.update({ where: { id: taskId }, data: input, select: { id: true } });
    const task = await this.get(context, workspaceId, projectId, taskId);
    this.events.publish('task.updated', { workspaceId, projectId, taskId });
    return task;
  }

  async move(context: AuthenticatedContext, workspaceId: string, projectId: string, taskId: string, destinationStatus: TaskStatus, beforeTaskId?: string, afterTaskId?: string, patch: TaskInput = {}) {
    const access = await this.projectAccess(context, workspaceId, projectId, true);
    const existing = await this.prisma.task.findFirst({ where: { id: taskId, projectId }, select: { creatorId: true, assigneeId: true, status: true, dueDate: true } });
    if (!existing) throw notFound();
    if (access.role === WorkspaceRole.MEMBER && existing.creatorId !== context.user.id && existing.assigneeId !== context.user.id) throw forbidden();
    if (beforeTaskId && afterTaskId) throw new BadRequestException({ code: 'INVALID_TASK_NEIGHBOR', message: 'Specify only one neighboring task' });
    try {
      const task = await this.prisma.$transaction(async (tx) => {
        const task = await tx.task.findFirst({ where: { id: taskId, projectId }, select: { status: true, position: true } });
        if (!task) throw notFound();
        const target = await tx.task.findMany({ where: { projectId, status: destinationStatus, id: { not: taskId } }, orderBy: [{ position: 'asc' }, { id: 'asc' }], select: { id: true } });
        const neighborId = beforeTaskId ?? afterTaskId;
        let index = beforeTaskId ? target.findIndex((item) => item.id === beforeTaskId) : afterTaskId ? target.findIndex((item) => item.id === afterTaskId) + 1 : target.length;
        if (neighborId && (index < 0 || (beforeTaskId && index >= target.length))) throw new BadRequestException({ code: 'INVALID_TASK_NEIGHBOR', message: 'Neighbor must be in the destination project and status column' });
        index = Math.max(0, Math.min(index, target.length));
        const ordered = [...target]; ordered.splice(index, 0, { id: taskId });
        if (task.status !== destinationStatus) await this.normalize(tx, projectId, task.status, taskId);
        for (const [position, item] of ordered.entries()) if (item.id !== taskId) await tx.task.update({ where: { id: item.id }, data: { position } });
        await tx.task.update({ where: { id: taskId }, data: { ...patch, status: destinationStatus, position: index }, select: { id: true } });
        for (const notification of this.buildTaskNotifications(context, workspaceId, projectId, taskId, existing, { ...patch, status: destinationStatus })) if (this.notifications) await this.notifications.createInTransaction(tx, notification);
        return tx.task.findUniqueOrThrow({ where: { id: taskId }, select: taskSelect });
      }, { isolationLevel: 'Serializable' });
      if (this.notifications) for (const notification of this.buildTaskNotifications(context, workspaceId, projectId, taskId, existing, { ...patch, status: destinationStatus })) this.notifications.publishCreated({ recipientId: notification.recipientId });
      this.events.publish('task.moved', { workspaceId, projectId, taskId });
      return task;
    } catch (error) { this.rethrowConflict(error, 'Task movement conflicted with another update'); }
  }

  async remove(context: AuthenticatedContext, workspaceId: string, projectId: string, taskId: string) {
    const access = await this.projectAccess(context, workspaceId, projectId, true); if (!managerRoles.includes(access.role)) throw forbidden();
    try {
      await this.prisma.$transaction(async (tx) => { const task = await tx.task.findFirst({ where: { id: taskId, projectId }, select: { status: true } }); if (!task) throw notFound(); await tx.task.delete({ where: { id: taskId } }); await this.normalize(tx, projectId, task.status); }, { isolationLevel: 'Serializable' });
      this.events.publish('task.deleted', { workspaceId, projectId, taskId });
    } catch (error) { this.rethrowConflict(error, 'Task could not be deleted'); }
  }

  async summary(context: AuthenticatedContext, workspaceId: string, projectId: string) { await this.projectAccess(context, workspaceId, projectId, false); const groups = await this.prisma.task.groupBy({ by: ['status'], where: { projectId }, _count: { _all: true } }); const counts = Object.fromEntries(groups.map((group) => [group.status, group._count._all])); const total = groups.reduce((sum, group) => sum + group._count._all, 0); const completed = counts[TaskStatus.DONE] ?? 0; return { total, completed, remaining: total - completed, completionPercentage: total === 0 ? 0 : Math.round((completed / total) * 100), byStatus: counts }; }

  private async normalize(tx: Prisma.TransactionClient, projectId: string, status: TaskStatus, excludedId?: string) { const tasks = await tx.task.findMany({ where: { projectId, status, ...(excludedId ? { id: { not: excludedId } } : {}) }, orderBy: [{ position: 'asc' }, { id: 'asc' }], select: { id: true } }); for (const [position, task] of tasks.entries()) await tx.task.update({ where: { id: task.id }, data: { position } }); }
  private async projectAccess(context: AuthenticatedContext, workspaceId: string, projectId: string, mutation: boolean) { const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: context.user.id } } }); if (!membership) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found' }); const project = await this.prisma.project.findFirst({ where: { id: projectId, workspaceId }, select: { archivedAt: true } }); if (!project) throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found' }); if (mutation && project.archivedAt) throw new ConflictException({ code: 'PROJECT_ARCHIVED', message: 'Archived projects cannot be changed' }); return membership; }
  private async validateAssignment(workspaceId: string, assigneeId: string | null | undefined) { if (assigneeId === undefined || assigneeId === null) return; const member = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: assigneeId } } }); if (!member) throw new BadRequestException({ code: 'INVALID_ASSIGNEE', message: 'Assignee must be a member of this workspace' }); }
  private buildTaskNotifications(context: AuthenticatedContext, workspaceId: string, projectId: string, taskId: string, existing: { creatorId: string | null; assigneeId: string | null; status: TaskStatus; dueDate: Date | null }, input: TaskInput): NotificationInput[] {
    const notifications: NotificationInput[] = [];
    const recipients = new Set<string>();
    if (input.assigneeId !== undefined && input.assigneeId !== existing.assigneeId) {
      if (input.assigneeId && input.assigneeId !== context.user.id) notifications.push({ recipientId: input.assigneeId, type: NotificationType.TASK_ASSIGNED, title: 'Task assigned', message: 'A task was assigned to you.', workspaceId, projectId, taskId });
      if (existing.assigneeId && existing.assigneeId !== context.user.id) notifications.push({ recipientId: existing.assigneeId, type: NotificationType.TASK_UNASSIGNED, title: 'Task unassigned', message: 'A task assignment was removed.', workspaceId, projectId, taskId });
    }
    if (input.status !== undefined && input.status !== existing.status) { if (existing.creatorId) recipients.add(existing.creatorId); if (existing.assigneeId) recipients.add(existing.assigneeId); for (const recipientId of recipients) if (recipientId !== context.user.id) notifications.push({ recipientId, type: NotificationType.TASK_STATUS_CHANGED, title: 'Task status changed', message: 'A task status changed.', workspaceId, projectId, taskId }); }
    if (input.dueDate !== undefined && (input.dueDate?.getTime() ?? null) !== (existing.dueDate?.getTime() ?? null)) { for (const recipientId of [existing.creatorId, existing.assigneeId]) if (recipientId && recipientId !== context.user.id) notifications.push({ recipientId, type: NotificationType.TASK_DUE_DATE_CHANGED, title: 'Task due date changed', message: 'A task due date changed.', workspaceId, projectId, taskId }); }
    return notifications;
  }
  private rethrowConflict(error: unknown, fallback: string): never { if (error instanceof NotFoundException || error instanceof ForbiddenException || error instanceof BadRequestException || error instanceof ConflictException) throw error; if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') throw new ConflictException({ code: 'TASK_CONFLICT', message: 'The task changed concurrently. Refresh and try again.' }); throw new ConflictException({ code: 'TASK_OPERATION_FAILED', message: fallback }); }
}
