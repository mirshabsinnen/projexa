import { Injectable, NotFoundException } from '@nestjs/common';
import { NotificationType, Prisma } from '../../generated/prisma/client.js';
import type { AuthenticatedContext } from '../auth/auth.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeEventService } from '../realtime/realtime-event.service.js';

const notificationSelect = { id: true, type: true, title: true, message: true, workspaceId: true, projectId: true, taskId: true, readAt: true, createdAt: true } as const;
export interface NotificationInput { recipientId: string; type: NotificationType; title: string; message: string; workspaceId: string; projectId?: string | null; taskId?: string | null; }

@Injectable()
export class NotificationService {
  constructor(private readonly prisma: PrismaService, private readonly events: RealtimeEventService) {}

  async list(context: AuthenticatedContext, page = 1, pageSize = 20, unreadOnly = false) {
    const where = this.visibleWhere(context, unreadOnly);
    const [total, items] = await this.prisma.$transaction([
      this.prisma.notification.count({ where }),
      this.prisma.notification.findMany({ where, select: notificationSelect, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    return { items, page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
  }

  async unreadCount(context: AuthenticatedContext) { return { unreadCount: await this.prisma.notification.count({ where: this.visibleWhere(context, true) }) }; }

  async markRead(context: AuthenticatedContext, notificationId: string) {
    const result = await this.prisma.notification.updateMany({ where: { ...this.visibleWhere(context, false), id: notificationId }, data: { readAt: new Date() } });
    if (result.count !== 1) throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found' });
    this.events.publishNotificationInvalidation(context.user.id);
  }

  async markAllRead(context: AuthenticatedContext) {
    const result = await this.prisma.notification.updateMany({ where: this.visibleWhere(context, true), data: { readAt: new Date() } });
    if (result.count > 0) this.events.publishNotificationInvalidation(context.user.id);
    return { updated: result.count };
  }

  async createInTransaction(tx: Prisma.TransactionClient, input: NotificationInput) {
    return tx.notification.create({ data: input, select: notificationSelect });
  }

  async createAndPublish(input: NotificationInput) {
    const notification = await this.prisma.notification.create({ data: input, select: notificationSelect });
    this.publishCreated({ recipientId: input.recipientId });
    return notification;
  }

  publishCreated(notification: { recipientId: string }) { this.events.publishNotificationInvalidation(notification.recipientId); }

  private visibleWhere(context: AuthenticatedContext, unreadOnly: boolean): Prisma.NotificationWhereInput {
    return { recipientId: context.user.id, ...(unreadOnly ? { readAt: null } : {}), workspace: { memberships: { some: { userId: context.user.id } } } };
  }
}
