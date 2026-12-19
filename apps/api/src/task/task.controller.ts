import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, HttpStatus, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { TaskPriority, TaskStatus } from '../../generated/prisma/client.js';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { AUTH_CONFIG, type AuthConfig } from '../auth/auth.config.js';
import { CsrfService } from '../auth/csrf.service.js';
import { validateJsonMutation } from '../auth/mutation-security.js';
import { TaskService, type TaskInput, type TaskListQuery } from './task.service.js';

@Controller('workspaces/:workspaceId/projects/:projectId/tasks')
@UseGuards(AuthGuard)
export class TaskController {
  constructor(private readonly tasks: TaskService, private readonly csrf: CsrfService, @Inject(AUTH_CONFIG) private readonly config: AuthConfig) {}

  @Post()
  create(@Req() request: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Param('projectId') projectId: string, @Body() body: Record<string, unknown>, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) {
    ids(workspaceId, projectId); rejectUnknown(body, ['title', 'description', 'status', 'priority', 'assigneeId', 'dueDate']); mutate(request, origin, token, this.config, this.csrf); return this.tasks.create(request.auth, workspaceId, projectId, { title: title(body.title), description: description(body.description), status: body.status === undefined ? TaskStatus.TODO : status(body.status), priority: body.priority === undefined ? TaskPriority.MEDIUM : priority(body.priority), assigneeId: optionalId(body.assigneeId), dueDate: dueDate(body.dueDate) });
  }

  @Get('summary')
  summary(@Req() request: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Param('projectId') projectId: string) { ids(workspaceId, projectId); return this.tasks.summary(request.auth, workspaceId, projectId); }

  @Get()
  list(@Req() request: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Param('projectId') projectId: string, @Query() query: Record<string, unknown>) { ids(workspaceId, projectId); return this.tasks.list(request.auth, workspaceId, projectId, parseQuery(query)); }

  @Patch(':taskId/move')
  move(@Req() request: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Param('projectId') projectId: string, @Param('taskId') taskId: string, @Body() body: Record<string, unknown>, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) { ids(workspaceId, projectId, taskId); rejectUnknown(body, ['destinationStatus', 'beforeTaskId', 'afterTaskId']); mutate(request, origin, token, this.config, this.csrf); const destinationStatus = status(body.destinationStatus); const beforeTaskId = optionalId(body.beforeTaskId) ?? undefined; const afterTaskId = optionalId(body.afterTaskId) ?? undefined; return this.tasks.move(request.auth, workspaceId, projectId, taskId, destinationStatus, beforeTaskId, afterTaskId); }

  @Get(':taskId')
  get(@Req() request: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Param('projectId') projectId: string, @Param('taskId') taskId: string) { ids(workspaceId, projectId, taskId); return this.tasks.get(request.auth, workspaceId, projectId, taskId); }

  @Patch(':taskId')
  update(@Req() request: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Param('projectId') projectId: string, @Param('taskId') taskId: string, @Body() body: Record<string, unknown>, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) { ids(workspaceId, projectId, taskId); rejectUnknown(body, ['title', 'description', 'status', 'priority', 'assigneeId', 'dueDate']); mutate(request, origin, token, this.config, this.csrf); const input: TaskInput = {}; if (body.title !== undefined) input.title = title(body.title); if (body.description !== undefined) input.description = description(body.description); if (body.status !== undefined) input.status = status(body.status); if (body.priority !== undefined) input.priority = priority(body.priority); if (body.assigneeId !== undefined) input.assigneeId = optionalId(body.assigneeId); if (body.dueDate !== undefined) input.dueDate = dueDate(body.dueDate); if (!Object.keys(input).length) throw invalid(); return this.tasks.update(request.auth, workspaceId, projectId, taskId, input); }

  @Delete(':taskId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Req() request: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Param('projectId') projectId: string, @Param('taskId') taskId: string, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) { ids(workspaceId, projectId, taskId); mutate(request, origin, token, this.config, this.csrf); await this.tasks.remove(request.auth, workspaceId, projectId, taskId); }
}

function parseQuery(query: Record<string, unknown>): TaskListQuery { const page = positive(query.page, 1, 100000); const pageSize = positive(query.pageSize, 20, 100); const sortBy = stringValue(query.sortBy ?? 'position', 20); const sortOrder = stringValue(query.sortOrder ?? 'asc', 4); if (!['title', 'createdAt', 'updatedAt', 'dueDate', 'position'].includes(sortBy) || !['asc', 'desc'].includes(sortOrder)) throw invalid(); const queryStatus = query.status === undefined ? undefined : status(query.status); const queryPriority = query.priority === undefined ? undefined : priority(query.priority); const search = query.search === undefined ? undefined : stringValue(query.search, 100); const assigneeId = query.assigneeId === undefined ? undefined : optionalId(query.assigneeId); return { page, pageSize, sortBy: sortBy as TaskListQuery['sortBy'], sortOrder: sortOrder as TaskListQuery['sortOrder'], status: queryStatus, priority: queryPriority, search, assigneeId: assigneeId ?? undefined }; }
function title(value: unknown): string { if (typeof value !== 'string' || !value.trim() || value.trim().length > 200) throw invalid(); return value.trim(); }
function description(value: unknown): string | null { if (value === undefined || value === null) return null; if (typeof value !== 'string' || value.trim().length > 10000) throw invalid(); return value.trim() || null; }
function status(value: unknown): TaskStatus { if (typeof value !== 'string' || !Object.values(TaskStatus).includes(value as TaskStatus)) throw invalid(); return value as TaskStatus; }
function priority(value: unknown): TaskPriority { if (typeof value !== 'string' || !Object.values(TaskPriority).includes(value as TaskPriority)) throw invalid(); return value as TaskPriority; }
function optionalId(value: unknown): string | null { if (value === null || value === undefined || value === '') return null; if (typeof value !== 'string' || !uuid(value)) throw invalid(); return value; }
function dueDate(value: unknown): Date | null { if (value === null || value === undefined || value === '') return null; if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid(); const date = new Date(`${value}T00:00:00.000Z`); if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw invalid(); return date; }
function stringValue(value: unknown, max: number): string { if (typeof value !== 'string' || value.length > max) throw invalid(); return value; }
function positive(value: unknown, fallback: number, max: number): number { if (value === undefined) return fallback; const text = stringValue(value, 8); if (!/^\d+$/.test(text)) throw invalid(); const parsed = Number(text); if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > max) throw invalid(); return parsed; }
function ids(...values: string[]): void { if (values.some((value) => !uuid(value))) throw invalid(); }
function rejectUnknown(body: Record<string, unknown>, allowed: string[]): void { if (Object.keys(body).some((key) => !allowed.includes(key))) throw invalid(); }
function uuid(value: string): boolean { return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value); }
function mutate(request: AuthenticatedRequest, origin: string | undefined, token: string | undefined, config: AuthConfig, csrf: CsrfService): void { validateJsonMutation(request, origin, token, config, csrf, request.auth.sessionId); }
function invalid(): BadRequestException { return new BadRequestException({ code: 'INVALID_INPUT', message: 'Invalid task input' }); }
