import { BadRequestException, Body, Controller, Get, Headers, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { AUTH_CONFIG, type AuthConfig } from '../auth/auth.config.js';
import { CsrfService } from '../auth/csrf.service.js';
import { validateJsonMutation } from '../auth/mutation-security.js';
import { ProjectService, type ProjectListQuery } from './project.service.js';
import { ProjectStatus } from '../../generated/prisma/client.js';

@Controller('workspaces/:workspaceId/projects')
@UseGuards(AuthGuard)
export class ProjectController {
  constructor(private readonly projects: ProjectService, private readonly csrf: CsrfService, @Inject(AUTH_CONFIG) private readonly config: AuthConfig) {}

  @Post()
  create(@Req() request: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Body() body: { name?: unknown; description?: unknown; status?: unknown }, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) {
    validId(workspaceId); validateJsonMutation(request, origin, token, this.config, this.csrf, request.auth.sessionId);
    return this.projects.create(request.auth, workspaceId, requiredName(body?.name), optionalDescription(body?.description), body?.status === undefined ? undefined : parseStatus(body.status));
  }

  @Get()
  list(@Req() request: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Query() query: Record<string, unknown>) {
    validId(workspaceId);
    return this.projects.list(request.auth, workspaceId, parseQuery(query));
  }

  @Get(':projectId')
  get(@Req() request: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Param('projectId') projectId: string) {
    validId(workspaceId); validId(projectId); return this.projects.get(request.auth, workspaceId, projectId);
  }

  @Patch(':projectId')
  update(@Req() request: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Param('projectId') projectId: string, @Body() body: { name?: unknown; description?: unknown; status?: unknown }, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) {
    validId(workspaceId); validId(projectId); validateJsonMutation(request, origin, token, this.config, this.csrf, request.auth.sessionId);
    const data: { name?: string; description?: string | null; status?: ProjectStatus } = {};
    if (body?.name !== undefined) data.name = requiredName(body.name);
    if (body?.description !== undefined) data.description = optionalDescription(body.description);
    if (body?.status !== undefined) data.status = parseStatus(body.status);
    if (!Object.keys(data).length) throw invalidInput();
    return this.projects.update(request.auth, workspaceId, projectId, data);
  }

  @Post(':projectId/archive')
  archive(@Req() request: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Param('projectId') projectId: string, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) {
    validId(workspaceId); validId(projectId); validateJsonMutation(request, origin, token, this.config, this.csrf, request.auth.sessionId); return this.projects.archive(request.auth, workspaceId, projectId);
  }

  @Post(':projectId/restore')
  restore(@Req() request: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Param('projectId') projectId: string, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) {
    validId(workspaceId); validId(projectId); validateJsonMutation(request, origin, token, this.config, this.csrf, request.auth.sessionId); return this.projects.restore(request.auth, workspaceId, projectId);
  }
}

function parseQuery(query: Record<string, unknown>): ProjectListQuery {
  const search = query.search === undefined ? undefined : stringQuery(query.search, 100, 'search');
  const page = positiveInt(query.page, 1, 100000, 'page');
  const pageSize = positiveInt(query.pageSize, 20, 100, 'pageSize');
  const sortBy = query.sortBy === undefined ? 'createdAt' : stringQuery(query.sortBy, 20, 'sortBy');
  const sortOrder = query.sortOrder === undefined ? 'desc' : stringQuery(query.sortOrder, 4, 'sortOrder');
  const status = query.status === undefined ? undefined : parseStatus(query.status);
  const archived = query.archived === undefined ? 'active' : stringQuery(query.archived, 8, 'archived');
  if (!['name', 'createdAt', 'updatedAt'].includes(sortBy)) throw invalidInput();
  if (!['asc', 'desc'].includes(sortOrder)) throw invalidInput();
  if (!['active', 'archived', 'all'].includes(archived)) throw invalidInput();
  return { search, page, pageSize, sortBy: sortBy as ProjectListQuery['sortBy'], sortOrder: sortOrder as ProjectListQuery['sortOrder'], status, archived: archived as ProjectListQuery['archived'] };
}

function requiredName(value: unknown): string { if (typeof value !== 'string' || !value.trim() || value.trim().length > 120) throw invalidInput(); return value.trim(); }
function optionalDescription(value: unknown): string | null { if (value === null || value === undefined) return null; if (typeof value !== 'string' || value.trim().length > 5000) throw invalidInput(); return value.trim() || null; }
function parseStatus(value: unknown): ProjectStatus { if (typeof value !== 'string' || !Object.values(ProjectStatus).includes(value as ProjectStatus)) throw invalidInput(); return value as ProjectStatus; }
function stringQuery(value: unknown, max: number, name: string): string { if (typeof value !== 'string' || value.length > max) throw new BadRequestException({ code: 'INVALID_INPUT', message: `Invalid project ${name}` }); return value; }
function positiveInt(value: unknown, fallback: number, max: number, name: string): number { if (value === undefined) return fallback; if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new BadRequestException({ code: 'INVALID_INPUT', message: `Invalid project ${name}` }); const parsed = Number(value); if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) throw invalidInput(); return parsed; }
function validId(value: string): void { if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw invalidInput(); }
function invalidInput(): BadRequestException { return new BadRequestException({ code: 'INVALID_INPUT', message: 'Invalid project input' }); }
