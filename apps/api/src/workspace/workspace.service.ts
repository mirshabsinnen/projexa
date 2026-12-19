import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { NotificationType, Prisma, WorkspaceRole } from '../../generated/prisma/client.js';
import { Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { normalizeEmail, type AuthenticatedContext } from '../auth/auth.service.js';
import { notifyWorkspaceMembershipRemoved } from '../realtime/realtime-invalidation.js';
import { NotificationService } from '../notification/notification.service.js';

const safeUserSelect = { id: true, email: true, displayName: true } as const;
const safeMemberSelect = { role: true, createdAt: true, user: { select: safeUserSelect } } as const;

@Injectable()
export class WorkspaceService {
  constructor(private readonly prisma: PrismaService, @Optional() private readonly notifications?: NotificationService) {}

  async create(context: AuthenticatedContext, name: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const workspace = await tx.workspace.create({ data: { name: name.trim() } });
        await tx.workspaceMembership.create({ data: { workspaceId: workspace.id, userId: context.user.id, role: WorkspaceRole.OWNER } });
        return { id: workspace.id, name: workspace.name, createdAt: workspace.createdAt, updatedAt: workspace.updatedAt, role: WorkspaceRole.OWNER };
      }, { isolationLevel: 'Serializable' });
    } catch (error) {
      this.rethrowKnown(error, 'Workspace could not be created');
    }
  }

  async list(context: AuthenticatedContext) {
    const memberships = await this.prisma.workspaceMembership.findMany({
      where: { userId: context.user.id }, orderBy: { createdAt: 'asc' },
      select: { role: true, workspace: { select: { id: true, name: true, createdAt: true, updatedAt: true } } },
    });
    return memberships.map(({ workspace, role }) => ({ ...workspace, role }));
  }

  async get(context: AuthenticatedContext, workspaceId: string) {
    const membership = await this.membership(context, workspaceId);
    return { id: membership.workspace.id, name: membership.workspace.name, createdAt: membership.workspace.createdAt, updatedAt: membership.workspace.updatedAt, role: membership.role };
  }

  async update(context: AuthenticatedContext, workspaceId: string, name: string) {
    await this.requireRole(context, workspaceId, [WorkspaceRole.OWNER, WorkspaceRole.ADMIN]);
    const result = await this.prisma.workspace.updateMany({ where: { id: workspaceId }, data: { name: name.trim() } });
    if (result.count !== 1) throw this.notFound();
    return this.get(context, workspaceId);
  }

  async members(context: AuthenticatedContext, workspaceId: string) {
    await this.membership(context, workspaceId);
    const rows = await this.prisma.workspaceMembership.findMany({ where: { workspaceId }, orderBy: { createdAt: 'asc' }, select: safeMemberSelect });
    return rows.map((row) => ({ ...row.user, role: row.role, joinedAt: row.createdAt }));
  }

  async addMember(context: AuthenticatedContext, workspaceId: string, email: string) {
    await this.requireRole(context, workspaceId, [WorkspaceRole.OWNER, WorkspaceRole.ADMIN]);
    const user = await this.prisma.user.findUnique({ where: { email: normalizeEmail(email) }, select: safeUserSelect });
    if (!user) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'No registered user matches that email' });
    try {
      await this.prisma.$transaction(async (tx) => {
        const actor = await tx.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: context.user.id } } });
        if (!actor || !this.canManageMembers(actor.role, WorkspaceRole.MEMBER)) throw this.forbidden();
        await tx.workspaceMembership.create({ data: { workspaceId, userId: user.id, role: WorkspaceRole.MEMBER } });
        if (this.notifications && user.id !== context.user.id) await this.notifications.createInTransaction(tx, { recipientId: user.id, type: NotificationType.WORKSPACE_MEMBER_ADDED, title: 'Added to workspace', message: 'You were added to a workspace.', workspaceId });
      }, { isolationLevel: 'Serializable' });
    } catch (error) { this.rethrowKnown(error, 'Member could not be added'); }
    if (this.notifications && user.id !== context.user.id) this.notifications.publishCreated({ recipientId: user.id });
    return { ...user, role: WorkspaceRole.MEMBER };
  }

  async changeRole(context: AuthenticatedContext, workspaceId: string, memberId: string, role: WorkspaceRole) {
    if (role === WorkspaceRole.OWNER) throw new ForbiddenException({ code: 'OWNERSHIP_TRANSFER_REQUIRED', message: 'Use ownership transfer to change the owner' });
    await this.requireRole(context, workspaceId, [WorkspaceRole.OWNER]);
    if (memberId === context.user.id) throw new ForbiddenException({ code: 'OWNER_PROTECTED', message: 'The owner cannot change their own role' });
    if (this.notifications) {
      try {
        await this.prisma.$transaction(async (tx) => {
          const actor = await tx.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: context.user.id } } });
          const target = await tx.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: memberId } } });
          if (!actor || actor.role !== WorkspaceRole.OWNER || !target || target.role === WorkspaceRole.OWNER) throw this.notFound();
          await tx.workspaceMembership.update({ where: { workspaceId_userId: { workspaceId, userId: memberId } }, data: { role } });
          await this.notifications?.createInTransaction(tx, { recipientId: memberId, type: NotificationType.WORKSPACE_ROLE_CHANGED, title: 'Workspace role changed', message: `Your workspace role is now ${role}.`, workspaceId });
        }, { isolationLevel: 'Serializable' });
      } catch (error) { this.rethrowKnown(error, 'Workspace role could not be changed'); }
      this.notifications.publishCreated({ recipientId: memberId });
      return this.member(context, workspaceId, memberId);
    }
    const result = await this.prisma.workspaceMembership.updateMany({ where: { workspaceId, userId: memberId, role: { in: [WorkspaceRole.ADMIN, WorkspaceRole.MEMBER] } }, data: { role } });
    if (result.count !== 1) throw this.notFound();
    return this.member(context, workspaceId, memberId);
  }

  async removeMember(context: AuthenticatedContext, workspaceId: string, memberId: string) {
    const actor = await this.requireRole(context, workspaceId, [WorkspaceRole.OWNER, WorkspaceRole.ADMIN]);
    if (memberId === context.user.id) throw new ForbiddenException({ code: 'USE_LEAVE', message: 'Use leave to remove your own membership' });
    try {
      await this.prisma.$transaction(async (tx) => {
        const target = await tx.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: memberId } } });
        if (!target) throw this.notFound();
        if (target.role === WorkspaceRole.OWNER || (actor.role === WorkspaceRole.ADMIN && target.role !== WorkspaceRole.MEMBER)) throw this.forbidden();
        await tx.workspaceMembership.delete({ where: { workspaceId_userId: { workspaceId, userId: memberId } } });
      }, { isolationLevel: 'Serializable' });
    } catch (error) { this.rethrowKnown(error, 'Member could not be removed'); }
    notifyWorkspaceMembershipRemoved(workspaceId, memberId);
  }

  async transferOwnership(context: AuthenticatedContext, workspaceId: string, targetId: string) {
    if (targetId === context.user.id) throw new ConflictException({ code: 'ALREADY_OWNER', message: 'You already own this workspace' });
    try {
      return await this.prisma.$transaction(async (tx) => {
        const actor = await tx.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: context.user.id } } });
        const target = await tx.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: targetId } } });
        if (!actor || actor.role !== WorkspaceRole.OWNER || !target) throw this.forbidden();
        await tx.workspaceMembership.update({ where: { workspaceId_userId: { workspaceId, userId: context.user.id } }, data: { role: WorkspaceRole.ADMIN } });
        await tx.workspaceMembership.update({ where: { workspaceId_userId: { workspaceId, userId: targetId } }, data: { role: WorkspaceRole.OWNER } });
        return { workspaceId, ownerId: targetId };
      }, { isolationLevel: 'Serializable' });
    } catch (error) { this.rethrowKnown(error, 'Ownership transfer could not be completed'); }
  }

  async leave(context: AuthenticatedContext, workspaceId: string) {
    const membership = await this.membership(context, workspaceId);
    if (membership.role === WorkspaceRole.OWNER) throw new ForbiddenException({ code: 'TRANSFER_OWNERSHIP_FIRST', message: 'Transfer ownership before leaving' });
    await this.prisma.workspaceMembership.delete({ where: { workspaceId_userId: { workspaceId, userId: context.user.id } } });
    notifyWorkspaceMembershipRemoved(workspaceId, context.user.id);
  }

  private async membership(context: AuthenticatedContext, workspaceId: string) {
    const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: context.user.id } }, include: { workspace: true } });
    if (!membership) throw this.notFound();
    return membership;
  }

  private async member(context: AuthenticatedContext, workspaceId: string, userId: string) {
    await this.membership(context, workspaceId);
    const row = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId } }, select: safeMemberSelect });
    if (!row) throw this.notFound();
    return { ...row.user, role: row.role, joinedAt: row.createdAt };
  }

  private async requireRole(context: AuthenticatedContext, workspaceId: string, roles: WorkspaceRole[]) {
    const membership = await this.membership(context, workspaceId);
    if (!roles.includes(membership.role)) throw this.forbidden();
    return membership;
  }

  private canManageMembers(actor: WorkspaceRole, target: WorkspaceRole) { return actor === WorkspaceRole.OWNER || (actor === WorkspaceRole.ADMIN && target === WorkspaceRole.MEMBER); }
  private notFound() { return new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found' }); }
  private forbidden() { return new ForbiddenException({ code: 'FORBIDDEN', message: 'You do not have permission for this workspace operation' }); }
  private rethrowKnown(error: unknown, fallback: string): never {
    if (error instanceof NotFoundException || error instanceof ForbiddenException || error instanceof ConflictException) throw error;
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException({ code: 'MEMBERSHIP_EXISTS', message: 'That user is already a workspace member' });
    throw new ConflictException({ code: 'WORKSPACE_OPERATION_FAILED', message: fallback });
  }
}
