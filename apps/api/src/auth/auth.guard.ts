import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { AuthService, type AuthenticatedContext } from './auth.service.js';

export interface AuthenticatedRequest extends Request {
  auth: AuthenticatedContext;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authenticated = await this.auth.getContext(request);
    if (!authenticated) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Authentication required' });
    request.auth = authenticated;
    return true;
  }
}
