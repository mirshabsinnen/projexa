import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { NotificationType, WorkspaceRole } from '../../generated/prisma/client.js';
import { Optional } from '@nestjs/common';
import type { AuthenticatedContext } from '../auth/auth.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeEventService } from '../realtime/realtime-event.service.js';
import { NotificationService } from '../notification/notification.service.js';
import type { NotificationInput } from '../notification/notification.service.js';

const author = { id: true, email: true, displayName: true } as const;
const commentSelect = { id: true, taskId: true, authorId: true, body: true, createdAt: true, updatedAt: true, author: { select: author } } as const;

@Injectable()
export class CommentService {
  constructor(private readonly prisma: PrismaService, private readonly events: RealtimeEventService, @Optional() private readonly notifications?: NotificationService) {}

  async list(context: AuthenticatedContext, workspaceId: string, projectId: string, taskId: string, page = 1, pageSize = 50) {
    await this.taskAccess(context, workspaceId, projectId, taskId, false);
    const where = { taskId };
    const [total, items] = await this.prisma.$transaction([this.prisma.comment.count({ where }), this.prisma.comment.findMany({ where, select: commentSelect, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize })]);
    return { items, page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
  }

  async create(context: AuthenticatedContext, workspaceId: string, projectId: string, taskId: string, body: string) {
    await this.taskAccess(context, workspaceId, projectId, taskId, true);
    let comment: { id: string; taskId: string; authorId: string; body: string; createdAt: Date; updatedAt: Date; author: { id: string; email: string; displayName: string } };
    const recipients = new Set<string>();
    if (this.notifications) {
      comment = await this.prisma.$transaction(async (tx) => {
        const created = await tx.comment.create({ data: { taskId, authorId: context.user.id, body }, select: commentSelect });
        const task = await tx.task.findUnique({ where: { id: taskId }, select: { creatorId: true, assigneeId: true } });
        const inputs: NotificationInput[] = [];
        for (const recipientId of new Set([task?.creatorId, task?.assigneeId])) if (recipientId && recipientId !== context.user.id) { recipients.add(recipientId); inputs.push({ recipientId, type: NotificationType.COMMENT_CREATED, title: 'New task comment', message: 'A new comment was added to a task you follow.', workspaceId, projectId, taskId }); }
        for (const input of inputs) await this.notifications?.createInTransaction(tx, input);
        return created;
      });
    } else comment = await this.prisma.comment.create({ data: { taskId, authorId: context.user.id, body }, select: commentSelect });
    this.events.publish('comment.created', { workspaceId, projectId, taskId, commentId: comment.id });
    if (this.notifications) for (const recipientId of recipients) this.notifications.publishCreated({ recipientId });
    return comment;
  }

  async update(context: AuthenticatedContext, workspaceId: string, projectId: string, taskId: string, commentId: string, body: string) {
    await this.taskAccess(context, workspaceId, projectId, taskId, true);
    const result = await this.prisma.comment.updateMany({ where: { id: commentId, taskId, authorId: context.user.id }, data: { body } });
    if (result.count !== 1) throw new NotFoundException({ code: 'COMMENT_NOT_FOUND', message: 'Comment not found' });
    const comment = await this.prisma.comment.findUniqueOrThrow({ where: { id: commentId }, select: commentSelect });
    this.events.publish('comment.updated', { workspaceId, projectId, taskId, commentId });
    return comment;
  }

  async remove(context: AuthenticatedContext, workspaceId: string, projectId: string, taskId: string, commentId: string) {
    const membership = await this.taskAccess(context, workspaceId, projectId, taskId, true);
    const result = await this.prisma.comment.deleteMany({ where: { id: commentId, taskId, ...(membership.role === WorkspaceRole.OWNER || membership.role === WorkspaceRole.ADMIN ? {} : { authorId: context.user.id }) } });
    if (result.count !== 1) throw new NotFoundException({ code: 'COMMENT_NOT_FOUND', message: 'Comment not found' });
    this.events.publish('comment.deleted', { workspaceId, projectId, taskId, commentId });
  }

  private async taskAccess(context: AuthenticatedContext, workspaceId: string, projectId: string, taskId: string, mutation: boolean) {
    const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: context.user.id } } });
    if (!membership) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found' });
    const project = await this.prisma.project.findFirst({ where: { id: projectId, workspaceId }, select: { archivedAt: true } });
    if (!project) throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found' });
    if (mutation && project.archivedAt) throw new ConflictException({ code: 'PROJECT_ARCHIVED', message: 'Archived projects cannot be changed' });
    const task = await this.prisma.task.findFirst({ where: { id: taskId, projectId }, select: { id: true } });
    if (!task) throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found' });
    return membership;
  }
}
