import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TaskStatus } from '../../generated/prisma/client.js';
import type { AuthenticatedContext } from '../auth/auth.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const safeUser = { id: true, email: true, displayName: true } as const;
const taskWhereBase = (projectIds: string[]): Prisma.TaskWhereInput => ({ projectId: { in: projectIds } });

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async workspace(context: AuthenticatedContext, workspaceId: string, includeArchived = false) {
    await this.requireMembership(context, workspaceId);
    const projects = await this.prisma.project.findMany({ where: { workspaceId, ...(includeArchived ? {} : { archivedAt: null }) }, select: { id: true, name: true, status: true, archivedAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] });
    return this.build(projects, workspaceId);
  }

  async project(context: AuthenticatedContext, workspaceId: string, projectId: string) {
    await this.requireMembership(context, workspaceId);
    const project = await this.prisma.project.findFirst({ where: { id: projectId, workspaceId }, select: { id: true, name: true, status: true, archivedAt: true } });
    if (!project) throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found' });
    return this.build([project], workspaceId);
  }

  private async build(projects: Array<{ id: string; name: string; status: string; archivedAt: Date | null }>, workspaceId: string) {
    const now = new Date();
    const projectIds = projects.map((project) => project.id);
    const where = taskWhereBase(projectIds);
    const openWhere: Prisma.TaskWhereInput = { ...where, status: { not: TaskStatus.DONE } };
    const [total, completed, statusGroups, priorityGroups, assignmentGroups, openAssignmentGroups, progressGroups, members, overdueTasks, upcomingTasks] = await Promise.all([
      projectIds.length ? this.prisma.task.count({ where }) : 0,
      projectIds.length ? this.prisma.task.count({ where: { ...where, status: TaskStatus.DONE } }) : 0,
      projectIds.length ? this.prisma.task.groupBy({ by: ['status'], where, _count: { _all: true } }) : [],
      projectIds.length ? this.prisma.task.groupBy({ by: ['priority'], where, _count: { _all: true } }) : [],
      projectIds.length ? this.prisma.task.groupBy({ by: ['assigneeId'], where, _count: { _all: true } }) : [],
      projectIds.length ? this.prisma.task.groupBy({ by: ['assigneeId'], where: openWhere, _count: { _all: true } }) : [],
      projectIds.length ? this.prisma.task.groupBy({ by: ['projectId', 'status'], where, _count: { _all: true } }) : [],
      this.prisma.workspaceMembership.findMany({ where: { workspaceId }, select: { user: { select: safeUser } }, orderBy: { userId: 'asc' } }),
      projectIds.length ? this.prisma.task.findMany({ where: { ...openWhere, dueDate: { lt: now } }, select: { id: true, title: true, dueDate: true, projectId: true }, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], take: 10 }) : [],
      projectIds.length ? this.prisma.task.findMany({ where: { ...openWhere, dueDate: { gt: now, lte: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000) } }, select: { id: true, title: true, dueDate: true, projectId: true }, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], take: 10 }) : [],
    ]);
    const statusCounts = Object.fromEntries(statusGroups.map((group) => [group.status, group._count._all]));
    const priorityCounts = Object.fromEntries(priorityGroups.map((group) => [group.priority, group._count._all]));
    const assignmentCounts = new Map(assignmentGroups.map((group) => [group.assigneeId ?? 'unassigned', group._count._all]));
    const openAssignmentCounts = new Map(openAssignmentGroups.map((group) => [group.assigneeId ?? 'unassigned', group._count._all]));
    const projectMap = new Map(projects.map((project) => [project.id, project]));
    const projectStatusCounts: Record<string, number> = {};
    for (const project of projects) projectStatusCounts[project.status] = (projectStatusCounts[project.status] ?? 0) + 1;
    const projectProgress = projects.map((project) => {
      const groups = progressGroups.filter((group) => group.projectId === project.id);
      const projectTotal = groups.reduce((sum, group) => sum + group._count._all, 0);
      const projectCompleted = groups.find((group) => group.status === TaskStatus.DONE)?._count._all ?? 0;
      return { projectId: project.id, name: project.name, status: project.status, archivedAt: project.archivedAt, total: projectTotal, completed: projectCompleted, remaining: projectTotal - projectCompleted, completionPercentage: projectTotal === 0 ? 0 : Math.round((projectCompleted / projectTotal) * 100) };
    });
    const workload: Array<{ userId: string | null; email: string | null; displayName: string; openTasks: number; totalTasks: number }> = members.map(({ user }) => ({ userId: user.id, email: user.email, displayName: user.displayName, openTasks: openAssignmentCounts.get(user.id) ?? 0, totalTasks: assignmentCounts.get(user.id) ?? 0 }));
    workload.push({ userId: null, email: null, displayName: 'Unassigned', openTasks: openAssignmentCounts.get('unassigned') ?? 0, totalTasks: assignmentCounts.get('unassigned') ?? 0 });
    return {
      generatedAt: now.toISOString(),
      projects: { total: projects.length, active: projects.filter((project) => !project.archivedAt).length, archived: projects.filter((project) => Boolean(project.archivedAt)).length, byStatus: projectStatusCounts },
      tasks: { total, completed, open: total - completed, completionPercentage: total === 0 ? 0 : Math.round((completed / total) * 100), byStatus: statusCounts, byPriority: priorityCounts, overdue: overdueTasks.length, upcoming: upcomingTasks.length, assigned: total - (assignmentCounts.get('unassigned') ?? 0), unassigned: assignmentCounts.get('unassigned') ?? 0 },
      projectProgress,
      workload,
      overdueTasks: overdueTasks.map((task) => ({ ...task, projectName: projectMap.get(task.projectId)?.name ?? 'Unavailable' })),
      upcomingTasks: upcomingTasks.map((task) => ({ ...task, projectName: projectMap.get(task.projectId)?.name ?? 'Unavailable' })),
    };
  }

  private async requireMembership(context: AuthenticatedContext, workspaceId: string) {
    const membership = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: context.user.id } } });
    if (!membership) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found' });
    return membership;
  }
}
