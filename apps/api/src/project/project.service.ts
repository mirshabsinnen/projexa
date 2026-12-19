import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, ProjectStatus, WorkspaceRole } from '../../generated/prisma/client.js';
import type { AuthenticatedContext } from '../auth/auth.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeEventService } from '../realtime/realtime-event.service.js';

const projectSelect = { id: true, workspaceId: true, name: true, description: true, status: true, archivedAt: true, createdAt: true, updatedAt: true } as const;
const editableRoles = [WorkspaceRole.OWNER, WorkspaceRole.ADMIN];
const notFound = () => new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found' });
const forbidden = () => new ForbiddenException({ code: 'FORBIDDEN', message: 'You do not have permission for this project operation' });

export interface ProjectListQuery {
  search?: string;
  page?: number;
  pageSize?: number;
  sortBy?: 'name' | 'createdAt' | 'updatedAt';
  sortOrder?: 'asc' | 'desc';
  status?: ProjectStatus;
  archived?: 'active' | 'archived' | 'all';
}

@Injectable()
export class ProjectService {
  constructor(private readonly prisma: PrismaService, private readonly events: RealtimeEventService) {}

  async create(context: AuthenticatedContext, workspaceId: string, name: string, description?: string | null, status: ProjectStatus = ProjectStatus.PLANNING) {
    await this.requireRole(context, workspaceId, editableRoles);
    try {
      const project = await this.prisma.project.create({ data: { workspaceId, name: name.trim(), description: description?.trim() || null, status }, select: projectSelect });
      this.events.publish('project.updated', { workspaceId, projectId: project.id });
      return project;
    } catch (error) {
      this.rethrow(error, 'Project could not be created');
    }
  }

  async list(context: AuthenticatedContext, workspaceId: string, query: ProjectListQuery) {
    await this.requireMembership(context, workspaceId);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const search = query.search?.trim();
    const where: Prisma.ProjectWhereInput = {
      workspaceId,
      ...(query.archived === 'archived' ? { archivedAt: { not: null } } : query.archived === 'all' ? {} : { archivedAt: null }),
      ...(query.status ? { status: query.status } : {}),
      ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { description: { contains: search, mode: 'insensitive' } }] } : {}),
    };
    const orderBy: Prisma.ProjectOrderByWithRelationInput[] = [{ [query.sortBy ?? 'createdAt']: query.sortOrder ?? 'desc' }, { id: 'asc' }];
    const [total, items] = await this.prisma.$transaction([
      this.prisma.project.count({ where }),
      this.prisma.project.findMany({ where, select: projectSelect, orderBy, skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    return { items, page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
  }

  async get(context: AuthenticatedContext, workspaceId: string, projectId: string) {
    await this.requireMembership(context, workspaceId);
    const project = await this.prisma.project.findFirst({ where: { id: projectId, workspaceId }, select: projectSelect });
    if (!project) throw notFound();
    return project;
  }

  async update(context: AuthenticatedContext, workspaceId: string, projectId: string, data: { name?: string; description?: string | null; status?: ProjectStatus }) {
    await this.requireRole(context, workspaceId, editableRoles);
    const existing = await this.prisma.project.findFirst({ where: { id: projectId, workspaceId }, select: { archivedAt: true } });
    if (!existing) throw notFound();
    if (existing.archivedAt) throw new ConflictException({ code: 'PROJECT_ARCHIVED', message: 'Archived projects must be restored before editing' });
    const result = await this.prisma.project.updateMany({ where: { id: projectId, workspaceId }, data: { ...(data.name === undefined ? {} : { name: data.name.trim() }), ...(data.description === undefined ? {} : { description: data.description?.trim() || null }), ...(data.status === undefined ? {} : { status: data.status }) } });
    if (result.count !== 1) throw notFound();
    const project = await this.get(context, workspaceId, projectId);
    this.events.publish('project.updated', { workspaceId, projectId });
    return project;
  }

  async archive(context: AuthenticatedContext, workspaceId: string, projectId: string) {
    await this.requireRole(context, workspaceId, editableRoles);
    const result = await this.prisma.project.updateMany({ where: { id: projectId, workspaceId, archivedAt: null }, data: { archivedAt: new Date() } });
    if (result.count === 0) {
      const project = await this.prisma.project.findFirst({ where: { id: projectId, workspaceId }, select: projectSelect });
      if (!project) throw notFound();
      return project;
    }
    const project = await this.get(context, workspaceId, projectId);
    this.events.publish('project.archived', { workspaceId, projectId });
    return project;
  }

  async restore(context: AuthenticatedContext, workspaceId: string, projectId: string) {
    await this.requireRole(context, workspaceId, editableRoles);
    const result = await this.prisma.project.updateMany({ where: { id: projectId, workspaceId, archivedAt: { not: null } }, data: { archivedAt: null } });
    if (result.count === 0) {
      const project = await this.prisma.project.findFirst({ where: { id: projectId, workspaceId }, select: projectSelect });
      if (!project) throw notFound();
      return project;
    }
    const project = await this.get(context, workspaceId, projectId);
    this.events.publish('project.restored', { workspaceId, projectId });
    return project;
  }

  private async requireMembership(context: AuthenticatedContext, workspaceId: string) {
    const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: context.user.id } } });
    if (!membership) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found' });
    return membership;
  }

  private async requireRole(context: AuthenticatedContext, workspaceId: string, roles: WorkspaceRole[]) {
    const membership = await this.requireMembership(context, workspaceId);
    if (!roles.includes(membership.role)) throw forbidden();
    return membership;
  }

  private rethrow(error: unknown, fallback: string): never {
    if (error instanceof NotFoundException || error instanceof ForbiddenException || error instanceof BadRequestException) throw error;
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException({ code: 'PROJECT_EXISTS', message: 'A project with that identity already exists' });
    throw new ConflictException({ code: 'PROJECT_OPERATION_FAILED', message: fallback });
  }
}
