import { BadRequestException, Controller, Get, Headers, Param, Patch, Query, Req, UseGuards } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { AUTH_CONFIG, type AuthConfig } from '../auth/auth.config.js';
import { CsrfService } from '../auth/csrf.service.js';
import { validateJsonMutation } from '../auth/mutation-security.js';
import { NotificationService } from './notification.service.js';

@Controller('notifications')
@UseGuards(AuthGuard)
export class NotificationController {
  constructor(private readonly notifications: NotificationService, private readonly csrf: CsrfService, @Inject(AUTH_CONFIG) private readonly config: AuthConfig) {}

  @Get()
  list(@Req() request: AuthenticatedRequest, @Query() query: Record<string, unknown>) { return this.notifications.list(request.auth, positive(query.page, 1, 100000), positive(query.pageSize, 20, 50), booleanQuery(query.unreadOnly)); }
  @Get('unread-count')
  unreadCount(@Req() request: AuthenticatedRequest) { return this.notifications.unreadCount(request.auth); }
  @Patch('read-all')
  readAll(@Req() request: AuthenticatedRequest, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) { mutate(request, origin, token, this.config, this.csrf); return this.notifications.markAllRead(request.auth); }
  @Patch(':notificationId/read')
  read(@Req() request: AuthenticatedRequest, @Param('notificationId') notificationId: string, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) { validId(notificationId); mutate(request, origin, token, this.config, this.csrf); return this.notifications.markRead(request.auth, notificationId); }
}

function mutate(request: AuthenticatedRequest, origin: string | undefined, token: string | undefined, config: AuthConfig, csrf: CsrfService): void { validateJsonMutation(request, origin, token, config, csrf, request.auth.sessionId); }
function validId(value: string): void { if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw new BadRequestException({ code: 'INVALID_INPUT', message: 'Invalid notification identifier' }); }
function positive(value: unknown, fallback: number, max: number): number { if (value === undefined) return fallback; if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new BadRequestException({ code: 'INVALID_INPUT', message: 'Invalid notification pagination' }); const result = Number(value); if (!Number.isSafeInteger(result) || result < 1 || result > max) throw new BadRequestException({ code: 'INVALID_INPUT', message: 'Invalid notification pagination' }); return result; }
function booleanQuery(value: unknown): boolean { if (value === undefined) return false; if (value === 'true') return true; if (value === 'false') return false; throw new BadRequestException({ code: 'INVALID_INPUT', message: 'Invalid unreadOnly value' }); }
