import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  NotFoundException,
  Post,
  Query,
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
import { GoogleOAuthService } from './google-oauth.service.js';
import { OAuthRateLimitService } from './oauth-rate-limit.service.js';

const JSON_CONTENT_TYPE = 'application/json';

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);
  constructor(
    private readonly auth: AuthService,
    private readonly csrf: CsrfService,
    private readonly google: GoogleOAuthService,
    private readonly oauthRateLimit: OAuthRateLimitService,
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

  @Get('capabilities')
  getCapabilities(@Res({ passthrough: true }) response: Response) {
    this.noStore(response);
    return { googleOAuthEnabled: this.google.isEnabled() };
  }

  @Post('google')
  async googleSignIn(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Headers('origin') origin?: string,
    @Headers('x-csrf-token') csrfToken?: string,
  ) {
    this.requireGoogleEnabled();
    this.oauthRateLimit.check(request, 'initiation');
    this.prepareMutation(request, response, origin, JSON_CONTENT_TYPE);
    this.auth.requireNoExistingSession(await this.auth.getContext(request));
    this.validateAnonymousCsrf(request, csrfToken);
    const result = await this.google.initiateSignIn(request.headers.cookie);
    response.append('Set-Cookie', result.browserBindingCookie);
    return { authorizationUrl: result.authorizationUrl };
  }

  @Post('google/link')
  async googleLink(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Headers('origin') origin?: string,
    @Headers('x-csrf-token') csrfToken?: string,
  ) {
    this.requireGoogleEnabled();
    this.oauthRateLimit.check(request, 'initiation');
    this.prepareMutation(request, response, origin, JSON_CONTENT_TYPE);
    const context = await this.auth.getContext(request);
    if (!context) throw unauthenticated();
    this.validateSessionCsrf(csrfToken, context.sessionId);
    const result = await this.google.initiateLink(context, request.headers.cookie);
    response.append('Set-Cookie', result.browserBindingCookie);
    return { authorizationUrl: result.authorizationUrl };
  }

  @Post('reauthenticate')
  async reauthenticate(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: { password?: string },
    @Headers('origin') origin?: string,
    @Headers('x-csrf-token') csrfToken?: string,
  ) {
    this.prepareMutation(request, response, origin, JSON_CONTENT_TYPE);
    const context = await this.auth.getContext(request);
    if (!context) throw unauthenticated();
    this.validateSessionCsrf(csrfToken, context.sessionId);
    if (typeof body?.password !== 'string' || body.password.length === 0) throw new BadRequestException({ code: 'INVALID_INPUT', message: 'Invalid reauthentication input' });
    await this.auth.reauthenticate(context, body.password);
    return { csrfToken: this.csrf.issue('session', context.sessionId, 30 * 60) };
  }

  @Get('google/callback')
  async googleCallback(
    @Req() request: Request,
    @Res() response: Response,
    @Query() query: Record<string, string | undefined>,
  ): Promise<void> {
    if (!this.google.isEnabled()) {
      response.redirect(`${this.config.webOrigin}/sign-in?oauth=unavailable`);
      return;
    }
    this.oauthRateLimit.check(request, 'callback');
    const redirect = (path: string) => response.redirect(`${this.config.webOrigin}${path}`);
    const parsed = parseGoogleCallback(request, query);
    if (!parsed.ok) {
      this.logger.warn(`oauth_callback_rejected:${parsed.reason}`);
      redirect(parsed.reason === 'provider_cancelled' ? '/sign-in?oauth=cancelled' : '/sign-in?oauth=invalid_callback');
      return;
    }
    if (parsed.cancelled) {
      this.logger.warn('oauth_callback_cancelled');
      redirect('/sign-in?oauth=cancelled');
      return;
    }
    try {
      const context = await this.auth.getContext(request);
      const result = await this.google.complete(
        new URL(this.config.oauth.enabled ? this.config.oauth.redirectUri : 'http://localhost:3001/api/v1/auth/google/callback'),
        parsed.state,
        parsed.code,
        request.headers.cookie,
        context?.sessionId,
      );
      if (result.token) this.setSessionCookie(response, result.token);
      redirect(result.intent === 'LINK' ? '/settings?oauth=linked' : '/dashboard?oauth=success');
    } catch (error) {
      const reason = this.safeOAuthFailureReason(error);
      this.logger.warn(`oauth_callback_failed:${reason}`);
      redirect(`/sign-in?oauth=${reason}`);
    }
  }

  @Get('accounts')
  async accounts(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    this.noStore(response);
    this.requireGoogleEnabled();
    const context = await this.auth.getContext(request);
    if (!context) throw unauthenticated();
    return { accounts: await this.google.listAccounts(context) };
  }

  @Post('google/unlink')
  @HttpCode(HttpStatus.NO_CONTENT)
  async unlinkGoogle(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: { accountId?: string },
    @Headers('origin') origin?: string,
    @Headers('x-csrf-token') csrfToken?: string,
  ): Promise<void> {
    this.requireGoogleEnabled();
    this.prepareMutation(request, response, origin, JSON_CONTENT_TYPE);
    const context = await this.auth.getContext(request);
    if (!context) throw unauthenticated();
    this.validateSessionCsrf(csrfToken, context.sessionId);
    if (!body || typeof body.accountId !== 'string' || !body.accountId) throw new BadRequestException({ code: 'INVALID_INPUT', message: 'Invalid account identifier' });
    await this.google.unlinkGoogle(context, body.accountId);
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
      stringifySetCookie({ name: SESSION_COOKIE, value: token, httpOnly: true, secure: this.config.secureCookies, sameSite: 'lax', path: '/', maxAge: this.config.sessionLifetimeSeconds }),
    );
  }

  private clearCookie(name: string): string {
    return stringifySetCookie({ name, value: '', httpOnly: true, secure: this.config.secureCookies, sameSite: 'lax', path: '/', maxAge: 0 });
  }

  private noStore(response: Response): void {
    response.setHeader('Cache-Control', 'no-store');
  }

  private safeOAuthFailureReason(error: unknown): string {
    if (error instanceof UnauthorizedException) return 'reauthentication_required';
    if (error instanceof BadRequestException) return 'invalid_callback';
    if (error instanceof Error && error.name === 'ConflictException') return 'account_conflict';
    return 'callback_failed';
  }

  private requireGoogleEnabled(): void {
    if (!this.google.isEnabled()) {
      throw new NotFoundException({ code: 'OAUTH_NOT_AVAILABLE', message: 'Authentication method unavailable' });
    }
  }

}

type GoogleCallbackParseResult =
  | { ok: true; state: string; code: string; cancelled: false }
  | { ok: true; state: string; cancelled: true }
  | { ok: false; reason: GoogleCallbackRejectReason };

type GoogleCallbackRejectReason =
  | 'missing_state'
  | 'duplicate_state'
  | 'empty_state'
  | 'duplicate_code'
  | 'missing_code'
  | 'empty_code'
  | 'duplicate_error'
  | 'empty_error'
  | 'provider_cancelled'
  | 'conflicting_response';

function parseGoogleCallback(
  request: Request,
  fallbackQuery: Record<string, string | undefined>,
): GoogleCallbackParseResult {
  const rawUrl = request.originalUrl ?? request.url;
  const rawSearch = rawUrl?.includes('?') ? rawUrl.slice(rawUrl.indexOf('?') + 1).split('#', 1)[0] : undefined;
  const values = new Map<string, string[]>();
  if (rawSearch !== undefined) {
    for (const [name, value] of new URLSearchParams(rawSearch)) {
      const existing = values.get(name) ?? [];
      existing.push(value);
      values.set(name, existing);
    }
  } else {
    for (const [name, value] of Object.entries(fallbackQuery)) {
      if (value !== undefined) values.set(name, [value]);
    }
  }

  const state = values.get('state') ?? [];
  const code = values.get('code') ?? [];
  const errors = values.get('error') ?? [];
  if (state.length === 0) return { ok: false, reason: 'missing_state' };
  if (state.length > 1) return { ok: false, reason: 'duplicate_state' };
  if (!state[0]) return { ok: false, reason: 'empty_state' };
  if (code.length > 1) return { ok: false, reason: 'duplicate_code' };
  if (errors.length > 1) return { ok: false, reason: 'duplicate_error' };
  if (errors.length === 1 && !errors[0]) return { ok: false, reason: 'empty_error' };
  if (errors.length === 1 && code.length > 0) return { ok: false, reason: 'conflicting_response' };
  if (errors.length === 1) return { ok: true, state: state[0], cancelled: true };
  if (code.length === 0) return { ok: false, reason: 'missing_code' };
  if (!code[0]) return { ok: false, reason: 'empty_code' };
  return { ok: true, state: state[0], code: code[0], cancelled: false };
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
