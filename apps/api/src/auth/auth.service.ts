import {
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { parseCookie } from 'cookie';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUTH_CONFIG } from './auth.config.js';
import type { AuthConfig } from './auth.config.js';
import { PasswordHashService } from './password-hash.service.js';
import { hashSessionToken, SessionTokenService } from './session-token.service.js';
import { notifySessionRevoked } from '../realtime/realtime-invalidation.js';

export const SESSION_COOKIE = 'projexa_session';
export const CSRF_EXPIRY_CODE = 'CSRF_TOKEN_EXPIRED';
const DUMMY_PASSWORD = '__projexa_dummy_password__';

export interface SafeUser {
  id: string;
  email: string;
  displayName: string;
}

export interface AuthenticatedContext {
  sessionId: string;
  user: SafeUser;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordHashes: PasswordHashService,
    private readonly sessionTokens: SessionTokenService,
    @Inject(AUTH_CONFIG) private readonly config: AuthConfig,
  ) {}

  async getContext(request: Request): Promise<AuthenticatedContext | null> {
    const token = this.getCookie(request, SESSION_COOKIE);
    if (!token) return null;

    const session = await this.prisma.session.findUnique({
      where: { tokenHash: this.sessionTokensHash(token) },
      include: { user: true },
    });
    if (!session || session.revokedAt || session.expiresAt <= new Date()) {
      return null;
    }

    return {
      sessionId: session.id,
      user: this.safeUser(session.user),
    };
  }

  requireNoExistingSession(context: AuthenticatedContext | null): void {
    if (context) {
      throw new ConflictException({
        code: 'ALREADY_AUTHENTICATED',
        message: 'Sign out before creating another session',
      });
    }
  }

  async register(input: {
    email: string;
    password: string;
    displayName: string;
  }): Promise<{ user: SafeUser; token: string; sessionId: string }> {
    const email = normalizeEmail(input.email);
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException({
        code: 'EMAIL_ALREADY_REGISTERED',
        message: 'An account with this email already exists',
      });
    }

    const passwordHash = await this.passwordHashes.hash(input.password);
    const sessionToken = this.sessionTokens.generate();
    const expiresAt = new Date(Date.now() + this.config.sessionLifetimeSeconds * 1000);
    const user = await this.prisma.user.create({
      data: {
        email,
        passwordHash,
        displayName: input.displayName.trim(),
        sessions: {
          create: {
            tokenHash: sessionToken.tokenHash,
            expiresAt,
            authenticatedAt: new Date(),
          },
        },
      },
      include: { sessions: { where: { tokenHash: sessionToken.tokenHash } } },
    });

    return {
      user: this.safeUser(user),
      token: sessionToken.token,
      sessionId: user.sessions[0].id,
    };
  }

  async signIn(input: {
    email: string;
    password: string;
  }): Promise<{ user: SafeUser; token: string; sessionId: string }> {
    const user = await this.prisma.user.findUnique({
      where: { email: normalizeEmail(input.email) },
    });
    if (!user) {
      await this.passwordHashes.hash(DUMMY_PASSWORD);
      throw this.invalidCredentials();
    }

    if (!user.passwordHash) {
      await this.passwordHashes.hash(DUMMY_PASSWORD);
      throw this.invalidCredentials();
    }

    const valid = await this.passwordHashes.verify(user.passwordHash, input.password);
    if (!valid) throw this.invalidCredentials();

    const sessionToken = this.sessionTokens.generate();
    const session = await this.prisma.session.create({
      data: {
        userId: user.id,
        tokenHash: sessionToken.tokenHash,
        expiresAt: new Date(Date.now() + this.config.sessionLifetimeSeconds * 1000),
        authenticatedAt: new Date(),
      },
    });
    return { user: this.safeUser(user), token: sessionToken.token, sessionId: session.id };
  }

  async signOut(context: AuthenticatedContext): Promise<void> {
    const result = await this.prisma.session.updateMany({
      where: { id: context.sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (result.count === 1) notifySessionRevoked(context.sessionId);
  }

  async reauthenticate(context: AuthenticatedContext, password: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: context.user.id } });
    if (!user?.passwordHash || !(await this.passwordHashes.verify(user.passwordHash, password))) {
      throw this.invalidCredentials();
    }
    await this.prisma.session.updateMany({
      where: { id: context.sessionId, userId: context.user.id, revokedAt: null, expiresAt: { gt: new Date() } },
      data: { authenticatedAt: new Date() },
    });
  }

  private invalidCredentials(): UnauthorizedException {
    return new UnauthorizedException({
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid email or password',
    });
  }

  private getCookie(request: Request, name: string): string | undefined {
    const header = request.headers.cookie;
    return header ? parseCookie(header)[name] : undefined;
  }

  private sessionTokensHash(token: string): string {
    return hashSessionToken(token);
  }

  private safeUser(user: { id: string; email: string; displayName: string }): SafeUser {
    return { id: user.id, email: user.email, displayName: user.displayName };
  }
}
