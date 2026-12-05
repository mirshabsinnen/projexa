import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import {
  authorizationCodeGrant,
  buildAuthorizationUrl,
  discovery,
  type Configuration,
} from 'openid-client';
import { AuthProvider, OAuthIntent } from '../../generated/prisma/enums.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUTH_CONFIG } from './auth.config.js';
import type { AuthConfig } from './auth.config.js';
import { AuthenticatedContext, SafeUser, normalizeEmail } from './auth.service.js';
import { OAuthTransactionService } from './oauth-transaction.service.js';
import { OAuthCryptoService } from './oauth-crypto.service.js';
import { SessionTokenService } from './session-token.service.js';

const GOOGLE_ISSUER = 'https://accounts.google.com';
const PROVIDER_TIMEOUT_SECONDS = 5;

export interface GoogleIdentity {
  subject: string;
  email: string;
  displayName: string;
  emailVerified: true;
  emailAuthoritative: boolean;
}

export interface GoogleInitiationResult {
  authorizationUrl: string;
  browserBindingCookie: string;
}

export class GoogleOAuthServiceError extends Error {
  readonly diagnosticCode: string;

  constructor(message = 'Google authentication could not be completed', diagnosticCode = 'oauth_failure') {
    super(message);
    this.name = 'GoogleOAuthServiceError';
    this.diagnosticCode = diagnosticCode;
  }
}

class GoogleIdentityValidationError extends GoogleOAuthServiceError {
  constructor(diagnosticCode: string) {
    super('Google identity could not be validated', diagnosticCode);
    this.name = 'GoogleIdentityValidationError';
  }
}

@Injectable()
export class GoogleOAuthService {
  private readonly logger = new Logger(GoogleOAuthService.name);
  private configurationPromise: Promise<Configuration> | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly transactions: OAuthTransactionService,
    private readonly crypto: OAuthCryptoService,
    private readonly sessions: SessionTokenService,
    @Inject(AUTH_CONFIG) private readonly config: AuthConfig,
  ) {}

  isEnabled(): boolean {
    return this.config.oauth.enabled;
  }

  async initiateSignIn(cookieHeader?: string): Promise<GoogleInitiationResult> {
    this.ensureEnabled();
    const transaction = await this.transactions.create({
      provider: AuthProvider.GOOGLE,
      intent: OAuthIntent.SIGN_IN,
      browserCookieHeader: cookieHeader,
    });
    return {
      authorizationUrl: await this.authorizationUrl(transaction),
      browserBindingCookie: transaction.browserBindingCookie,
    };
  }

  async initiateLink(context: AuthenticatedContext, cookieHeader?: string): Promise<GoogleInitiationResult> {
    this.ensureEnabled();
    const transaction = await this.transactions.create({
      provider: AuthProvider.GOOGLE,
      intent: OAuthIntent.LINK,
      initiatingSessionId: context.sessionId,
      browserCookieHeader: cookieHeader,
    });
    return {
      authorizationUrl: await this.authorizationUrl(transaction),
      browserBindingCookie: transaction.browserBindingCookie,
    };
  }

  async complete(
    callbackUrl: URL,
    state: string,
    code: string,
    browserCookieHeader: string | undefined,
    currentSessionId?: string,
  ): Promise<{ user: SafeUser; token?: string; intent: OAuthIntent }> {
    this.ensureEnabled();
    let intent: typeof OAuthIntent.SIGN_IN | typeof OAuthIntent.LINK;
    let exchange: Awaited<ReturnType<OAuthTransactionService['consume']>>;
    try {
      intent = await this.transactions.inspectIntent(state, AuthProvider.GOOGLE);
      exchange = await this.transactions.consume(
        state,
        AuthProvider.GOOGLE,
        browserCookieHeader,
        intent === OAuthIntent.LINK ? currentSessionId : undefined,
      );
    } catch {
      this.logger.warn('oauth_transaction_claim_failed');
      throw new GoogleOAuthServiceError();
    }

    try {
      const identity = await this.exchange(callbackUrl, state, code, exchange.codeVerifier, exchange.nonceHash);
      if (exchange.intent === OAuthIntent.LINK) {
        if (!exchange.initiatingSessionId) throw new GoogleOAuthServiceError();
        await this.linkAccount(exchange.initiatingSessionId, identity);
        const user = await this.userForSession(exchange.initiatingSessionId);
        return { user, intent: exchange.intent };
      }
      return { ...(await this.signInOrRegister(identity)), intent: exchange.intent };
    } catch (error) {
      if (error instanceof ConflictException || error instanceof UnauthorizedException) throw error;
      if (error instanceof GoogleIdentityValidationError) {
        this.logFailure('oauth_identity_validation_failed', error);
        throw error;
      }
      if (error instanceof GoogleOAuthServiceError && error.diagnosticCode !== 'oauth_failure') throw error;
      this.logFailure('oauth_identity_or_account_stage_failed', error);
      throw new GoogleOAuthServiceError();
    }
  }

  async listAccounts(context: AuthenticatedContext): Promise<Array<{ id: string; provider: AuthProvider }>> {
    const accounts = await this.prisma.authAccount.findMany({
      where: { userId: context.user.id },
      select: { id: true, provider: true },
      orderBy: { createdAt: 'asc' },
    });
    return accounts;
  }

  async unlinkGoogle(context: AuthenticatedContext, accountId: string): Promise<void> {
    this.ensureEnabled();
    await this.prisma.$transaction(async (tx) => {
      const session = await tx.session.findUnique({
        where: { id: context.sessionId },
        select: { id: true, userId: true, expiresAt: true, revokedAt: true, authenticatedAt: true },
      });
      this.requireRecentSession(session);
      const user = await tx.user.findUnique({
        where: { id: context.user.id },
        select: { id: true, passwordHash: true },
      });
      if (!user || user.id !== session?.userId) throw new UnauthorizedException();
      const account = await tx.authAccount.findUnique({ where: { id: accountId } });
      if (!account || account.userId !== user.id || account.provider !== AuthProvider.GOOGLE) {
        throw new GoogleOAuthServiceError();
      }
      const count = await tx.authAccount.count({ where: { userId: user.id } });
      if (!user.passwordHash && count <= 1) throw new ConflictException({ code: 'LAST_AUTH_METHOD', message: 'Keep at least one sign-in method' });
      await tx.authAccount.deleteMany({ where: { id: account.id, userId: user.id, provider: AuthProvider.GOOGLE } });
    }, { isolationLevel: 'Serializable' }).catch((error) => {
      if (error instanceof ConflictException || error instanceof UnauthorizedException || error instanceof GoogleOAuthServiceError) throw error;
      throw new GoogleOAuthServiceError();
    });
  }

  private async signInOrRegister(identity: GoogleIdentity): Promise<{ user: SafeUser; token: string }> {
    const sessionToken = this.sessions.generate();
    let stage = 'account_lookup';
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const account = await tx.authAccount.findUnique({
          where: { provider_providerAccountId: { provider: AuthProvider.GOOGLE, providerAccountId: identity.subject } },
          include: { user: true },
        });
        const user = account?.user ?? await this.createGoogleUser(tx, identity);
        stage = 'session_issuance';
        const session = await tx.session.create({
          data: {
            userId: user.id,
            tokenHash: sessionToken.tokenHash,
            expiresAt: new Date(Date.now() + this.config.sessionLifetimeSeconds * 1000),
            authenticatedAt: new Date(),
          },
        });
        return { user, sessionId: session.id };
      }, { isolationLevel: 'Serializable' });
      return { user: this.safeUser(result.user), token: sessionToken.token };
    } catch (error) {
      this.logFailure('oauth_account_persistence_failed', error, stage);
      if (error instanceof ConflictException) throw error;
      throw new GoogleOAuthServiceError('Google account could not be persisted', 'account_persistence_failed');
    }
  }

  private logFailure(operation: string, error: unknown, stage?: string): void {
    const details = diagnosticDetails(error);
    const suffix = stage ? `:${stage}` : '';
    this.logger.warn(`${operation}${suffix}:${details.category}:${details.code}`);
  }

  private async createGoogleUser(tx: Prisma.TransactionClient, identity: GoogleIdentity) {
    const existingEmail = await tx.user.findUnique({ where: { email: identity.email } });
    if (existingEmail) {
      throw new ConflictException({ code: 'GOOGLE_ACCOUNT_LINK_REQUIRED', message: 'Sign in with your existing account before linking Google' });
    }
    return tx.user.create({
      data: {
        email: identity.email,
        passwordHash: null,
        displayName: identity.displayName,
        emailVerifiedAt: identity.emailAuthoritative ? new Date() : null,
        authAccounts: { create: { provider: AuthProvider.GOOGLE, providerAccountId: identity.subject } },
      },
    });
  }

  private async linkAccount(sessionId: string, identity: GoogleIdentity): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const session = await tx.session.findUnique({
        where: { id: sessionId },
        select: { id: true, userId: true, expiresAt: true, revokedAt: true, authenticatedAt: true },
      });
      this.requireRecentSession(session);
      const account = await tx.authAccount.findUnique({
        where: { provider_providerAccountId: { provider: AuthProvider.GOOGLE, providerAccountId: identity.subject } },
      });
      if (account && account.userId !== session?.userId) throw new ConflictException({ code: 'GOOGLE_ACCOUNT_ALREADY_LINKED', message: 'That Google account is already linked' });
      if (!account && session) await tx.authAccount.create({ data: { userId: session.userId, provider: AuthProvider.GOOGLE, providerAccountId: identity.subject } });
    }, { isolationLevel: 'Serializable' }).catch((error) => {
      if (error instanceof ConflictException || error instanceof UnauthorizedException || error instanceof GoogleOAuthServiceError) throw error;
      throw new GoogleOAuthServiceError();
    });
  }

  private async userForSession(sessionId: string): Promise<SafeUser> {
    const session = await this.prisma.session.findUnique({ where: { id: sessionId }, include: { user: true } });
    if (!session) throw new UnauthorizedException();
    return this.safeUser(session.user);
  }

  private async authorizationUrl(transaction: { state: string; nonce: string; pkceChallenge: string; pkceMethod: 'S256' }): Promise<string> {
    const config = await this.providerConfiguration();
    return buildAuthorizationUrl(config, {
      redirect_uri: this.enabledConfig().redirectUri,
      response_type: 'code',
      scope: this.enabledConfig().scopes.join(' '),
      state: transaction.state,
      nonce: transaction.nonce,
      code_challenge: transaction.pkceChallenge,
      code_challenge_method: transaction.pkceMethod,
    }).toString();
  }

  private async exchange(url: URL, state: string, code: string, verifier: string, nonceHash: string): Promise<GoogleIdentity> {
    const config = await this.providerConfiguration();
    const callback = new URL(url.toString());
    callback.searchParams.set('code', code);
    callback.searchParams.set('state', state);
    let tokens: Awaited<ReturnType<typeof authorizationCodeGrant>>;
    try {
      tokens = await authorizationCodeGrant(config, callback, { expectedState: state, idTokenExpected: true, pkceCodeVerifier: verifier });
    } catch (error) {
      this.logFailure('oauth_provider_exchange_failed', error);
      throw new GoogleOAuthServiceError('Google provider exchange failed', 'provider_exchange_failed');
    }
    const claims = tokens.claims();
    if (!claims) throw new GoogleIdentityValidationError('missing_id_token');
    if (typeof claims.sub !== 'string' || !claims.sub) throw new GoogleIdentityValidationError('missing_subject');
    if (typeof claims.email !== 'string' || !claims.email) throw new GoogleIdentityValidationError('missing_email');
    if (claims.email_verified !== true) throw new GoogleIdentityValidationError('email_not_verified');
    if (claims.iss !== GOOGLE_ISSUER) throw new GoogleIdentityValidationError('issuer_mismatch');
    if (!this.audienceMatches(claims.aud)) throw new GoogleIdentityValidationError('audience_mismatch');
    if (claims.azp !== undefined && claims.azp !== this.enabledConfig().clientId) throw new GoogleIdentityValidationError('authorized_party_mismatch');
    if (typeof claims.exp !== 'number' || claims.exp * 1000 <= Date.now()) throw new GoogleIdentityValidationError('expired_id_token');
    if (typeof claims.nonce !== 'string' || !this.crypto.verifyDigest(claims.nonce, nonceHash)) throw new GoogleIdentityValidationError('nonce_mismatch');
    const email = normalizeEmail(claims.email);
    const domain = email.split('@')[1] ?? '';
    const authoritative = domain === 'gmail.com' || (typeof claims.hd === 'string' && claims.hd.toLowerCase() === domain);
    return { subject: claims.sub, email, displayName: typeof claims.name === 'string' && claims.name.trim() ? claims.name.trim().slice(0, 100) : email.split('@')[0].slice(0, 100), emailVerified: true, emailAuthoritative: authoritative };
  }

  private audienceMatches(audience: string | string[] | undefined): boolean {
    const clientId = this.enabledConfig().clientId;
    return typeof audience === 'string' ? audience === clientId : Array.isArray(audience) && audience.includes(clientId);
  }

  private async providerConfiguration(): Promise<Configuration> {
    this.ensureEnabled();
    if (!this.configurationPromise) {
      const oauth = this.enabledConfig();
      this.configurationPromise = discovery(new URL(GOOGLE_ISSUER), oauth.clientId, oauth.clientSecret, undefined, { timeout: PROVIDER_TIMEOUT_SECONDS }).then((configuration) => {
        configuration.timeout = PROVIDER_TIMEOUT_SECONDS;
        return configuration;
      }).catch(() => { this.configurationPromise = undefined; this.logger.warn('oauth_provider_discovery_failed'); throw new GoogleOAuthServiceError(); });
    }
    return this.configurationPromise;
  }

  private requireRecentSession(session: { userId?: string; id: string; expiresAt: Date; revokedAt: Date | null; authenticatedAt: Date | null } | null): void {
    if (!session || session.revokedAt || session.expiresAt <= new Date() || !session.authenticatedAt || session.authenticatedAt > new Date() || Date.now() - session.authenticatedAt.getTime() > this.enabledConfig().recentAuthenticationWindowSeconds * 1000) throw new UnauthorizedException();
  }

  private enabledConfig() {
    if (!this.config.oauth.enabled) throw new GoogleOAuthServiceError('Google OAuth is disabled');
    return this.config.oauth;
  }

  private ensureEnabled(): void { if (!this.config.oauth.enabled) throw new GoogleOAuthServiceError('Google OAuth is disabled'); }

  private safeUser(user: { id: string; email: string; displayName: string }): SafeUser { return { id: user.id, email: user.email, displayName: user.displayName }; }
}

const KNOWN_LIBRARY_CODES = new Set([
  'OAUTH_INVALID_RESPONSE',
  'OAUTH_INVALID_TOKEN_RESPONSE',
  'OAUTH_JWT_CLAIM_COMPARISON_FAILED',
  'OAUTH_INVALID_ID_TOKEN',
  'OAUTH_REQUEST_CONSTRUCTION_FAILED',
  'OAUTH_RESPONSE_IS_NOT_CONFORM',
  'OAUTH_PARSE_ERROR',
]);

function diagnosticDetails(error: unknown): { category: string; code: string } {
  if (error instanceof GoogleIdentityValidationError) return { category: 'identity_validation', code: error.diagnosticCode };
  if (error instanceof GoogleOAuthServiceError) return { category: 'oauth_service', code: error.diagnosticCode };
  if (error instanceof ConflictException) return { category: 'http_conflict', code: 'conflict' };
  if (error instanceof UnauthorizedException) return { category: 'http_unauthorized', code: 'unauthorized' };
  if (error && typeof error === 'object') {
    const candidate = error as { code?: unknown; name?: unknown; error?: unknown };
    if (typeof candidate.code === 'string' && /^P\d{4}$/.test(candidate.code)) return { category: 'prisma', code: candidate.code };
    if (typeof candidate.code === 'string' && KNOWN_LIBRARY_CODES.has(candidate.code)) return { category: 'openid_client', code: candidate.code };
    if (typeof candidate.error === 'string' && /^[a-z_]+$/.test(candidate.error)) return { category: 'oauth_protocol', code: candidate.error };
    if (candidate.name === 'TypeError') return { category: 'type_error', code: 'type_error' };
  }
  return { category: 'unknown', code: 'unknown' };
}
