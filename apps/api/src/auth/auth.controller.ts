import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { parseCookie, stringifySetCookie } from 'cookie';
import { CsrfService, CSRF_BOOTSTRAP_COOKIE } from './csrf.service.js';
import {
  AuthService,
  CSRF_EXPIRY_CODE,
  SESSION_COOKIE,
} from './auth.service.js';
import { AUTH_CONFIG } from './auth.config.js';
import type { AuthConfig } from './auth.config.js';
import { Inject } from '@nestjs/common';

const JSON_CONTENT_TYPE = 'application/json';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly csrf: CsrfService,
    @Inject(AUTH_CONFIG) private readonly config: AuthConfig,
  ) {}

  @Get('csrf')
  getCsrf(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    this.noStore(response);
    const session = this.auth.getContext(request);
    return session.then((context) => {
      if (context) {
        response.append('Set-Cookie', this.clearCookie(CSRF_BOOTSTRAP_COOKIE));
        return {
          csrfToken: this.csrf.issue('session', context.sessionId, 30 * 60),
        };
      }

      const cookies = this.cookies(request);
      if (cookies[SESSION_COOKIE]) {
        response.append('Set-Cookie', this.clearCookie(SESSION_COOKIE));
      }
      let bootstrapNonce = cookies[CSRF_BOOTSTRAP_COOKIE];
      if (!bootstrapNonce) {
        bootstrapNonce = cryptoNonce();
        response.append(
          'Set-Cookie',
          stringifySetCookie({ name: CSRF_BOOTSTRAP_COOKIE, value: bootstrapNonce, maxAge: 600, httpOnly: true, secure: false, sameSite: 'lax', path: '/' }),
        );
      }
      return {
        csrfToken: this.csrf.issue('anonymous', bootstrapNonce, 600),
      };
    });
  }

  @Post('register')
  async register(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: RegisterBody,
    @Headers('origin') origin?: string,
    @Headers('x-csrf-token') csrfToken?: string,
  ) {
    this.prepareMutation(request, response, origin, JSON_CONTENT_TYPE);
    this.auth.requireNoExistingSession(await this.auth.getContext(request));
    this.validateAnonymousCsrf(request, csrfToken);
    validateRegisterBody(body);
    const result = await this.auth.register(body);
    this.setSessionCookie(response, result.token);
    return {
      user: result.user,
      csrfToken: this.csrf.issue('session', result.sessionId, 30 * 60),
    };
  }

  @Post('sign-in')
  async signIn(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: SignInBody,
    @Headers('origin') origin?: string,
    @Headers('x-csrf-token') csrfToken?: string,
  ) {
    this.prepareMutation(request, response, origin, JSON_CONTENT_TYPE);
    this.auth.requireNoExistingSession(await this.auth.getContext(request));
    this.validateAnonymousCsrf(request, csrfToken);
    validateSignInBody(body);
    const result = await this.auth.signIn(body);
    this.setSessionCookie(response, result.token);
    return {
      user: result.user,
      csrfToken: this.csrf.issue('session', result.sessionId, 30 * 60),
    };
  }

  @Post('sign-out')
  @HttpCode(HttpStatus.NO_CONTENT)
  async signOut(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Headers('origin') origin?: string,
    @Headers('x-csrf-token') csrfToken?: string,
  ): Promise<void> {
    this.prepareMutation(request, response, origin, JSON_CONTENT_TYPE);
    const context = await this.auth.getContext(request);
    if (!context) throw unauthenticated();
    this.validateSessionCsrf(csrfToken, context.sessionId);
    await this.auth.signOut(context);
    response.append('Set-Cookie', this.clearCookie(SESSION_COOKIE));
    response.append('Set-Cookie', this.clearCookie(CSRF_BOOTSTRAP_COOKIE));
  }

  @Get('me')
  async me(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    this.noStore(response);
    const context = await this.auth.getContext(request);
    if (!context) throw unauthenticated();
    return { user: context.user };
  }

  private validateAnonymousCsrf(request: Request, token?: string): void {
    const bootstrap = this.cookies(request)[CSRF_BOOTSTRAP_COOKIE];
    if (!token || !bootstrap || !this.csrf.validate(token, 'anonymous', bootstrap)) {
      throw csrfExpired();
    }
  }

  private validateSessionCsrf(token: string | undefined, sessionId: string): void {
    if (!token || !this.csrf.validate(token, 'session', sessionId)) {
      throw csrfExpired();
    }
  }

  private prepareMutation(
    request: Request,
    response: Response,
    origin: string | undefined,
    contentType: string,
  ): void {
    this.noStore(response);
    if (origin !== this.config.webOrigin) {
      throw csrfForbidden();
    }
    const requestContentType = request.headers['content-type']
      ?.split(';', 1)[0]
      .trim()
      .toLowerCase();
    if (requestContentType !== contentType) {
      throw csrfForbidden();
    }
  }

  private cookies(request: Request): Record<string, string | undefined> {
    return request.headers.cookie ? parseCookie(request.headers.cookie) : {};
  }

  private setSessionCookie(response: Response, token: string): void {
    response.append(
      'Set-Cookie',
      stringifySetCookie({ name: SESSION_COOKIE, value: token, httpOnly: true, secure: false, sameSite: 'lax', path: '/', maxAge: this.config.sessionLifetimeSeconds }),
    );
  }

  private clearCookie(name: string): string {
    return stringifySetCookie({ name, value: '', httpOnly: true, secure: false, sameSite: 'lax', path: '/', maxAge: 0 });
  }

  private noStore(response: Response): void {
    response.setHeader('Cache-Control', 'no-store');
  }
}

interface RegisterBody {
  email: string;
  password: string;
  displayName: string;
}

interface SignInBody {
  email: string;
  password: string;
}

function validateRegisterBody(body: RegisterBody): void {
  if (
    typeof body?.email !== 'string' ||
    typeof body.password !== 'string' ||
    typeof body.displayName !== 'string' ||
    body.password.length < 12 ||
    body.password.length > 128 ||
    body.displayName.trim().length === 0 ||
    body.displayName.trim().length > 100
  ) {
    throw new BadRequestException({ code: 'INVALID_INPUT', message: 'Invalid registration input' });
  }
}

function validateSignInBody(body: SignInBody): void {
  if (typeof body?.email !== 'string' || typeof body.password !== 'string') {
    throw new BadRequestException({ code: 'INVALID_INPUT', message: 'Invalid sign-in input' });
  }
}

function csrfForbidden(): ForbiddenException {
  return new ForbiddenException({ code: 'CSRF_VALIDATION_FAILED', message: 'CSRF validation failed' });
}

function csrfExpired(): ForbiddenException {
  return new ForbiddenException({ code: CSRF_EXPIRY_CODE, message: 'CSRF token expired or invalid' });
}

function unauthenticated(): UnauthorizedException {
  return new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Authentication required' });
}

function cryptoNonce(): string {
  return randomBytes(32).toString('base64url');
}
