import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { AnalyticsService } from './analytics.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const context = { user: { id: 'user-1', email: 'user@example.com', displayName: 'User' }, sessionId: 'session-1' } as never;

function createPrisma() {
  return {
    workspaceMembership: { findUnique: vi.fn(), findMany: vi.fn() },
    project: { findMany: vi.fn(), findFirst: vi.fn() },
    task: { count: vi.fn(), groupBy: vi.fn(), findMany: vi.fn() },
  } as unknown as PrismaService;
}

function emptyAggregates(prisma: PrismaService) {
  const mock = prisma as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>;
  mock.task.count.mockResolvedValue(0);
  mock.task.groupBy.mockResolvedValue([]);
  mock.task.findMany.mockResolvedValue([]);
  mock.workspaceMembership.findMany.mockResolvedValue([]);
}

describe('AnalyticsService', () => {
  it('rejects users who are not members of the workspace', async () => {
    const prisma = createPrisma();
    (prisma.workspaceMembership.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    const service = new AnalyticsService(prisma);
    const projectFindMany = Reflect.get(prisma.project, 'findMany') as ReturnType<typeof vi.fn>;

    await expect(service.workspace(context, 'workspace-1')).rejects.toBeInstanceOf(NotFoundException);
    expect(projectFindMany).not.toHaveBeenCalled();
  });

  it('returns deterministic zero metrics for an empty authorized workspace', async () => {
    const prisma = createPrisma();
    (prisma.workspaceMembership.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({ role: 'MEMBER' });
    (prisma.project.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    emptyAggregates(prisma);
    const result = await new AnalyticsService(prisma).workspace(context, 'workspace-1');

    expect(result.projects).toEqual({ total: 0, active: 0, archived: 0, byStatus: {} });
    expect(result.tasks).toMatchObject({ total: 0, completed: 0, open: 0, completionPercentage: 0, overdue: 0, upcoming: 0, assigned: 0, unassigned: 0 });
    expect(result.workload).toEqual([{ userId: null, email: null, displayName: 'Unassigned', openTasks: 0, totalTasks: 0 }]);
  });

  it('excludes archived projects from the default query and includes them only when requested', async () => {
    const prisma = createPrisma();
    (prisma.workspaceMembership.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({ role: 'OWNER' });
    (prisma.project.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    emptyAggregates(prisma);
    const service = new AnalyticsService(prisma);

    await service.workspace(context, 'workspace-1');
    await service.workspace(context, 'workspace-1', true);

    const projectFindMany = Reflect.get(prisma.project, 'findMany') as ReturnType<typeof vi.fn>;
    expect(projectFindMany).toHaveBeenNthCalledWith(1, expect.objectContaining({ where: { workspaceId: 'workspace-1', archivedAt: null } }));
    expect(projectFindMany).toHaveBeenNthCalledWith(2, expect.objectContaining({ where: { workspaceId: 'workspace-1' } }));
  });
});
