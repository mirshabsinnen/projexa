import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, HttpStatus, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { AUTH_CONFIG, type AuthConfig } from '../auth/auth.config.js';
import { CsrfService } from '../auth/csrf.service.js';
import { validateJsonMutation } from '../auth/mutation-security.js';
import { CommentService } from './comment.service.js';

@Controller('workspaces/:workspaceId/projects/:projectId/tasks/:taskId/comments')
@UseGuards(AuthGuard)
export class CommentController {
  constructor(private readonly comments: CommentService, private readonly csrf: CsrfService, @Inject(AUTH_CONFIG) private readonly config: AuthConfig) {}

  @Get()
  list(@Req() request: AuthenticatedRequest, @Param() params: Record<string, string>, @Query() query: Record<string, unknown>) { ids(params); return this.comments.list(request.auth, params.workspaceId, params.projectId, params.taskId, positive(query.page, 1, 100000), positive(query.pageSize, 50, 100)); }

  @Post()
  create(@Req() request: AuthenticatedRequest, @Param() params: Record<string, string>, @Body() body: Record<string, unknown>, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) { ids(params); mutate(request, origin, token, this.config, this.csrf); rejectUnknown(body, ['body']); return this.comments.create(request.auth, params.workspaceId, params.projectId, params.taskId, content(body.body)); }

  @Patch(':commentId')
  update(@Req() request: AuthenticatedRequest, @Param() params: Record<string, string>, @Body() body: Record<string, unknown>, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) { ids(params, params.commentId); mutate(request, origin, token, this.config, this.csrf); rejectUnknown(body, ['body']); return this.comments.update(request.auth, params.workspaceId, params.projectId, params.taskId, params.commentId, content(body.body)); }

  @Delete(':commentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Req() request: AuthenticatedRequest, @Param() params: Record<string, string>, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) { ids(params, params.commentId); mutate(request, origin, token, this.config, this.csrf); await this.comments.remove(request.auth, params.workspaceId, params.projectId, params.taskId, params.commentId); }
}

function ids(params: Record<string, string>, commentId?: string): void { for (const value of [params.workspaceId, params.projectId, params.taskId, commentId]) if (value !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw invalid(); }
function content(value: unknown): string { if (typeof value !== 'string' || !value.trim() || value.trim().length > 5000) throw invalid(); return value.trim(); }
function rejectUnknown(body: Record<string, unknown>, allowed: string[]): void { if (Object.keys(body).some((key) => !allowed.includes(key))) throw invalid(); }
function positive(value: unknown, fallback: number, max: number): number { if (value === undefined) return fallback; if (typeof value !== 'string' || !/^\d+$/.test(value)) throw invalid(); const result = Number(value); if (!Number.isSafeInteger(result) || result < 1 || result > max) throw invalid(); return result; }
function mutate(request: AuthenticatedRequest, origin: string | undefined, token: string | undefined, config: AuthConfig, csrf: CsrfService): void { validateJsonMutation(request, origin, token, config, csrf, request.auth.sessionId); }
function invalid(): BadRequestException { return new BadRequestException({ code: 'INVALID_INPUT', message: 'Invalid comment input' }); }
