import { Inject, Injectable } from '@nestjs/common';
import { AuthProvider, OAuthIntent } from '../../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AUTH_CONFIG } from './auth.config.js';
import type { AuthConfig } from './auth.config.js';
import { OAuthBrowserBindingService } from './oauth-browser-binding.service.js';
import { OAuthCryptoService, isCanonicalOAuthRandomToken } from './oauth-crypto.service.js';

const MAX_CLEANUP_BATCH_SIZE = 100;

export interface SignInTransactionInput {
  provider: typeof AuthProvider.GOOGLE;
  intent: typeof OAuthIntent.SIGN_IN;
  browserCookieHeader?: string;
}

export interface LinkTransactionInput {
  provider: typeof AuthProvider.GOOGLE;
  intent: typeof OAuthIntent.LINK;
  /** This ID must come from the trusted authenticated request context, never the request body. */
  initiatingSessionId: string;
  browserCookieHeader?: string;
}

export type CreateOAuthTransactionInput = SignInTransactionInput | LinkTransactionInput;

export interface OAuthTransactionInitiation {
  transactionId: string;
  provider: typeof AuthProvider.GOOGLE;
  intent: typeof OAuthIntent.SIGN_IN | typeof OAuthIntent.LINK;
  state: string;
  nonce: string;
  pkceChallenge: string;
  pkceMethod: 'S256';
  browserBindingCookie: string;
  expiresAt: Date;
}

export interface OAuthTokenExchangeContext {
  transactionId: string;
  provider: typeof AuthProvider.GOOGLE;
  intent: typeof OAuthIntent.SIGN_IN | typeof OAuthIntent.LINK;
  nonceHash: string;
  codeVerifier: string;
  initiatingSessionId: string | null;
}

export interface OAuthCleanupResult {
  deletedCount: number;
  batchSize: number;
}

export class OAuthTransactionServiceError extends Error {
  constructor(message = 'OAuth transaction could not be processed') {
    super(message);
    this.name = 'OAuthTransactionServiceError';
  }
}

@Injectable()
export class OAuthTransactionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: OAuthCryptoService,
    private readonly browserBinding: OAuthBrowserBindingService,
    @Inject(AUTH_CONFIG) private readonly config: AuthConfig,
  ) {}

  async create(
    input: CreateOAuthTransactionInput,
    now?: Date,
  ): Promise<OAuthTransactionInitiation> {
    this.ensureEnabled();
    const effectiveNow = now ?? await this.databaseNow(this.prisma);
    const stateAndNonce = this.crypto.generateStateAndNonce();
    const pkce = this.crypto.generatePkce();
    const stateHash = this.crypto.hash(stateAndNonce.state);
    const nonceHash = this.crypto.hash(stateAndNonce.nonce);
    const browserBinding = this.browserBinding.issueOrReuse(input.browserCookieHeader);
    const browserBindingHash = this.browserBinding.hash(browserBinding.token);
    const codeVerifierCiphertext = this.crypto.encryptCodeVerifier(pkce.verifier, stateHash);
    const oauthConfig = this.config.oauth;
    if (!oauthConfig.enabled) throw new OAuthTransactionServiceError('OAuth transactions are disabled');
    const expiresAt = new Date(effectiveNow.getTime() + oauthConfig.transactionLifetimeSeconds * 1000);

    try {
      const transaction = await this.prisma.$transaction(async (tx) => {
        if (input.intent === OAuthIntent.LINK) {
          const session = await tx.session.findUnique({
            where: { id: input.initiatingSessionId },
            select: { id: true, expiresAt: true, revokedAt: true, authenticatedAt: true },
          });
          this.requireRecentSession(session, effectiveNow);
        }

        return tx.oAuthTransaction.create({
          data: {
            provider: input.provider,
            intent: input.intent,
            stateHash,
            nonceHash,
            browserBindingHash,
            codeVerifierCiphertext,
            initiatingSessionId: input.intent === OAuthIntent.LINK ? input.initiatingSessionId : null,
            expiresAt,
          },
          select: { id: true, expiresAt: true },
        });
      }, { isolationLevel: 'Serializable' });

      return {
        transactionId: transaction.id,
        provider: input.provider,
        intent: input.intent,
        state: stateAndNonce.state,
        nonce: stateAndNonce.nonce,
        pkceChallenge: pkce.challenge,
        pkceMethod: pkce.method,
        browserBindingCookie: browserBinding.cookie,
        expiresAt: transaction.expiresAt,
      };
    } catch (error) {
      if (error instanceof OAuthTransactionServiceError) throw error;
      throw new OAuthTransactionServiceError('OAuth transaction could not be created');
    }
  }

  async inspectIntent(
    state: string,
    provider: typeof AuthProvider.GOOGLE,
  ): Promise<typeof OAuthIntent.SIGN_IN | typeof OAuthIntent.LINK> {
    this.ensureEnabled();
    if (!isCanonicalOAuthRandomToken(state)) throw new OAuthTransactionServiceError();
    const transaction = await this.prisma.oAuthTransaction.findUnique({
      where: { stateHash: this.crypto.hash(state) },
      select: { provider: true, intent: true, consumedAt: true, expiresAt: true },
    });
    const now = await this.databaseNow(this.prisma);
    if (!transaction || transaction.provider !== provider || transaction.consumedAt || transaction.expiresAt <= now) {
      throw new OAuthTransactionServiceError();
    }
    return transaction.intent;
  }

  async consume(
    state: string,
    provider: typeof AuthProvider.GOOGLE,
    browserCookieHeader: string | undefined,
    initiatingSessionId?: string,
    requestedNow?: Date,
  ): Promise<OAuthTokenExchangeContext> {
    this.ensureEnabled();
    if (!isCanonicalOAuthRandomToken(state)) throw new OAuthTransactionServiceError();
    const stateHash = this.crypto.hash(state);

    let claimed: {
      id: string;
      intent: typeof OAuthIntent.SIGN_IN | typeof OAuthIntent.LINK;
      nonceHash: string;
      codeVerifierCiphertext: string;
      initiatingSessionId: string | null;
    };

    try {
      claimed = await this.prisma.$transaction(async (tx) => {
        const claimTime = requestedNow ?? await this.databaseNow(tx);
        const transaction = await tx.oAuthTransaction.findUnique({ where: { stateHash } });
        if (!transaction || transaction.provider !== provider || transaction.consumedAt || transaction.expiresAt <= claimTime) {
          throw new OAuthTransactionServiceError();
        }
        if (!this.browserBinding.verify(browserCookieHeader, transaction.browserBindingHash)) {
          throw new OAuthTransactionServiceError();
        }

        if (transaction.intent === OAuthIntent.SIGN_IN) {
          if (transaction.initiatingSessionId !== null || initiatingSessionId !== undefined) {
            throw new OAuthTransactionServiceError();
          }
        } else {
          if (!initiatingSessionId || transaction.initiatingSessionId !== initiatingSessionId) {
            throw new OAuthTransactionServiceError();
          }
          const session = await tx.session.findUnique({
            where: { id: initiatingSessionId },
            select: { id: true, expiresAt: true, revokedAt: true, authenticatedAt: true },
          });
          this.requireRecentSession(session, claimTime);
        }

        const claimedCount = await tx.oAuthTransaction.updateMany({
          where: {
            id: transaction.id,
            stateHash,
            provider,
            intent: transaction.intent,
            browserBindingHash: transaction.browserBindingHash,
            consumedAt: null,
            expiresAt: { gt: claimTime },
            initiatingSessionId: transaction.initiatingSessionId,
          },
          data: { consumedAt: claimTime },
          limit: 1,
        });
        if (claimedCount.count !== 1) throw new OAuthTransactionServiceError();

        return {
          id: transaction.id,
          intent: transaction.intent,
          nonceHash: transaction.nonceHash,
          codeVerifierCiphertext: transaction.codeVerifierCiphertext,
          initiatingSessionId: transaction.initiatingSessionId,
        };
      }, { isolationLevel: 'Serializable' });
    } catch (error) {
      if (error instanceof OAuthTransactionServiceError) throw error;
      throw new OAuthTransactionServiceError();
    }

    let codeVerifier: string;
    try {
      codeVerifier = this.crypto.decryptCodeVerifier(claimed.codeVerifierCiphertext, stateHash);
    } catch {
      throw new OAuthTransactionServiceError();
    }

    return {
      transactionId: claimed.id,
      provider,
      intent: claimed.intent,
      nonceHash: claimed.nonceHash,
      codeVerifier,
      initiatingSessionId: claimed.initiatingSessionId,
    };
  }

  async cleanupExpired(now?: Date, batchSize = MAX_CLEANUP_BATCH_SIZE): Promise<OAuthCleanupResult> {
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_CLEANUP_BATCH_SIZE) {
      throw new OAuthTransactionServiceError('Invalid OAuth cleanup batch size');
    }
    const cleanupTime = now ?? await this.databaseNow(this.prisma);
    const result = await this.prisma.oAuthTransaction.deleteMany({
      where: { expiresAt: { lte: cleanupTime } },
      limit: batchSize,
    });
    return { deletedCount: result.count, batchSize };
  }

  private ensureEnabled(): void {
    if (!this.config.oauth.enabled) throw new OAuthTransactionServiceError('OAuth transactions are disabled');
  }

  private async databaseNow(tx: { $queryRaw: <T>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T> }): Promise<Date> {
    // CURRENT_TIMESTAMP is fixed at transaction start. Use the wall clock so a
    // lock wait cannot make an expired transaction appear valid or make a
    // freshly authenticated session appear to be from the future.
    const rows = await tx.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS "now"`;
    const currentTime = rows[0]?.now;
    if (!(currentTime instanceof Date) || Number.isNaN(currentTime.getTime())) {
      throw new OAuthTransactionServiceError();
    }
    return currentTime;
  }

  private requireRecentSession(
    session: { id: string; expiresAt: Date; revokedAt: Date | null; authenticatedAt: Date | null } | null,
    now: Date,
  ): void {
    if (!session || session.revokedAt || session.expiresAt <= now || !session.authenticatedAt) {
      throw new OAuthTransactionServiceError();
    }
    const recentAuthenticationWindowSeconds = this.config.oauth.enabled
      ? this.config.oauth.recentAuthenticationWindowSeconds
      : 0;
    const earliestValidAuthentication = new Date(
      now.getTime() - recentAuthenticationWindowSeconds * 1000,
    );
    if (session.authenticatedAt > now || session.authenticatedAt < earliestValidAuthentication) {
      throw new OAuthTransactionServiceError();
    }
  }
}
