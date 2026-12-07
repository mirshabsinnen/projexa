import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthConfig } from './auth.config.js';
import type { AuthenticatedRequest } from './auth.guard.js';
import type { CsrfService } from './csrf.service.js';

export function validateJsonMutation(
  request: Request,
  origin: string | undefined,
  token: string | undefined,
  config: AuthConfig,
  csrf: CsrfService,
  sessionId: AuthenticatedRequest['auth']['sessionId'],
): void {
  if (origin !== config.webOrigin) {
    throw new ForbiddenException({ code: 'CSRF_VALIDATION_FAILED', message: 'CSRF validation failed' });
  }

  const contentType = request.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase();
  if (contentType !== 'application/json' || !token || !csrf.validate(token, 'session', sessionId)) {
    throw new ForbiddenException({ code: 'CSRF_TOKEN_EXPIRED', message: 'CSRF token expired or invalid' });
  }
}
