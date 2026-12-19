import { BadRequestException, Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { AnalyticsService } from './analytics.service.js';

@Controller('workspaces')
@UseGuards(AuthGuard)
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get(':workspaceId/analytics')
  workspace(@Req() request: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Query('includeArchived') includeArchived?: string) {
    validId(workspaceId); return this.analytics.workspace(request.auth, workspaceId, parseBoolean(includeArchived));
  }

  @Get(':workspaceId/projects/:projectId/analytics')
  project(@Req() request: AuthenticatedRequest, @Param('workspaceId') workspaceId: string, @Param('projectId') projectId: string) {
    validId(workspaceId); validId(projectId); return this.analytics.project(request.auth, workspaceId, projectId);
  }
}

function parseBoolean(value?: string): boolean { if (value === undefined) return false; if (value === 'true') return true; if (value === 'false') return false; throw new BadRequestException({ code: 'INVALID_INPUT', message: 'Invalid includeArchived value' }); }
function validId(value: string): void { if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw new BadRequestException({ code: 'INVALID_INPUT', message: 'Invalid analytics identifier' }); }
