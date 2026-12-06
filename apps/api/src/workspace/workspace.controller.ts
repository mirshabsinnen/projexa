import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Headers, HttpCode, HttpStatus, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { WorkspaceRole } from '../../generated/prisma/enums.js';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { AuthService } from '../auth/auth.service.js';
import { CsrfService } from '../auth/csrf.service.js';
import { AUTH_CONFIG } from '../auth/auth.config.js';
import type { AuthConfig } from '../auth/auth.config.js';
import { Inject } from '@nestjs/common';
import { WorkspaceService } from './workspace.service.js';

@Controller('workspaces')
@UseGuards(AuthGuard)
export class WorkspaceController {
  constructor(private readonly workspaces: WorkspaceService, private readonly auth: AuthService, private readonly csrf: CsrfService, @Inject(AUTH_CONFIG) private readonly config: AuthConfig) {}

  @Post()
  async create(@Req() request: AuthenticatedRequest, @Body() body: { name?: string }, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) {
    this.mutation(request, origin, token); const name = requiredName(body?.name); return this.workspaces.create(request.auth, name);
  }
  @Get()
  list(@Req() request: AuthenticatedRequest) { return this.workspaces.list(request.auth); }
  @Get(':workspaceId')
  get(@Req() request: AuthenticatedRequest, @Param('workspaceId') id: string) { validId(id); return this.workspaces.get(request.auth, id); }
  @Patch(':workspaceId')
  update(@Req() request: AuthenticatedRequest, @Param('workspaceId') id: string, @Body() body: { name?: string }, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) { validId(id); this.mutation(request, origin, token); return this.workspaces.update(request.auth, id, requiredName(body?.name)); }
  @Get(':workspaceId/members')
  members(@Req() request: AuthenticatedRequest, @Param('workspaceId') id: string) { validId(id); return this.workspaces.members(request.auth, id); }
  @Post(':workspaceId/members')
  add(@Req() request: AuthenticatedRequest, @Param('workspaceId') id: string, @Body() body: { email?: string }, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) { validId(id); this.mutation(request, origin, token); if (typeof body?.email !== 'string' || !body.email.trim()) throw invalidInput(); return this.workspaces.addMember(request.auth, id, body.email); }
  @Patch(':workspaceId/members/:memberId')
  role(@Req() request: AuthenticatedRequest, @Param('workspaceId') id: string, @Param('memberId') memberId: string, @Body() body: { role?: string }, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) { validId(id); validId(memberId); this.mutation(request, origin, token); if (body?.role !== WorkspaceRole.ADMIN && body?.role !== WorkspaceRole.MEMBER) throw invalidInput(); return this.workspaces.changeRole(request.auth, id, memberId, body.role as WorkspaceRole); }
  @Delete(':workspaceId/members/:memberId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Req() request: AuthenticatedRequest, @Param('workspaceId') id: string, @Param('memberId') memberId: string, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) { validId(id); validId(memberId); this.mutation(request, origin, token); await this.workspaces.removeMember(request.auth, id, memberId); }
  @Post(':workspaceId/transfer-ownership')
  transfer(@Req() request: AuthenticatedRequest, @Param('workspaceId') id: string, @Body() body: { memberId?: string }, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) { validId(id); this.mutation(request, origin, token); if (!body?.memberId) throw invalidInput(); validId(body.memberId); return this.workspaces.transferOwnership(request.auth, id, body.memberId); }
  @Post(':workspaceId/leave')
  @HttpCode(HttpStatus.NO_CONTENT)
  async leave(@Req() request: AuthenticatedRequest, @Param('workspaceId') id: string, @Headers('origin') origin?: string, @Headers('x-csrf-token') token?: string) { validId(id); this.mutation(request, origin, token); await this.workspaces.leave(request.auth, id); }

  private mutation(request: Request, origin: string | undefined, token: string | undefined) {
    if (origin !== this.config.webOrigin) throw new ForbiddenException({ code: 'CSRF_VALIDATION_FAILED', message: 'CSRF validation failed' });
    const contentType = request.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase();
    if (contentType !== 'application/json' || !token || !this.csrf.validate(token, 'session', (request as AuthenticatedRequest).auth.sessionId)) throw new ForbiddenException({ code: 'CSRF_TOKEN_EXPIRED', message: 'CSRF token expired or invalid' });
  }
}

function requiredName(name: unknown): string { if (typeof name !== 'string' || !name.trim() || name.trim().length > 120) throw invalidInput(); return name.trim(); }
function validId(value: string): void { if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw invalidInput(); }
function invalidInput(): BadRequestException { return new BadRequestException({ code: 'INVALID_INPUT', message: 'Invalid workspace input' }); }
