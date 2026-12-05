import { describe, expect, it, vi } from 'vitest';
import { AuthProvider, OAuthIntent } from '../../generated/prisma/enums.ts';
import type { AuthConfig } from './auth.config.js';
import { OAuthBrowserBindingService, OAUTH_BROWSER_BINDING_COOKIE } from './oauth-browser-binding.service.js';
import { OAuthCryptoService } from './oauth-crypto.service.js';
import {
  OAuthTransactionService,
  OAuthTransactionServiceError,
} from './oauth-transaction.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const encryptionKey = Buffer.from(Array.from({ length: 32 }, (_, index) => index + 1)).toString('base64');

function config(enabled = true): AuthConfig {
  return {
    webOrigin: 'http://localhost:3000',
    csrfSigningKey: 'synthetic-csrf-signing-key',
    sessionLifetimeSeconds: 2_592_000,
    isProduction: false,
    secureCookies: false,
    oauth: enabled
      ? {
          enabled: true,
          clientId: 'synthetic-client-id',
          clientSecret: 'synthetic-client-secret',
          redirectUri: 'http://localhost:3001/api/v1/auth/google/callback',
          encryptionKeyBase64: encryptionKey,
          transactionLifetimeSeconds: 600,
          recentAuthenticationWindowSeconds: 600,
          pkceMethod: 'S256',
          scopes: ['openid', 'email', 'profile'],
        }
      : { enabled: false },
  };
}

function createFixture() {
  const rows: any[] = [];
  const sessions = new Map<string, any>();
  const tx = {
    $queryRaw: vi.fn(async () => [{ now: new Date('2026-12-04T00:00:00.000Z') }]),
    session: {
      findUnique: vi.fn(async ({ where }: any) => sessions.get(where.id) ?? null),
    },
    oAuthTransaction: {
      create: vi.fn(async ({ data, select }: any) => {
        const row = { id: `tx-${rows.length + 1}`, createdAt: new Date(), consumedAt: null, ...data };
        rows.push(row);
        return Object.fromEntries(Object.keys(select).map((key) => [key, row[key]]));
      }),
      findUnique: vi.fn(async ({ where }: any) => rows.find((row) => row.stateHash === where.stateHash) ?? null),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const row = rows.find((candidate) =>
          candidate.id === where.id &&
          candidate.stateHash === where.stateHash &&
          candidate.provider === where.provider &&
          candidate.intent === where.intent &&
          candidate.browserBindingHash === where.browserBindingHash &&
          candidate.consumedAt === null &&
          candidate.expiresAt > where.expiresAt.gt &&
          candidate.initiatingSessionId === where.initiatingSessionId,
        );
        if (!row) return { count: 0 };
        row.consumedAt = data.consumedAt;
        return { count: 1 };
      }),
      deleteMany: vi.fn(async ({ where, limit }: any) => {
        const eligible = rows.filter((row) => row.expiresAt <= where.expiresAt.lte).slice(0, limit);
        for (const row of eligible) rows.splice(rows.indexOf(row), 1);
        return { count: eligible.length };
      }),
    },
  };
  const prisma = {
    $transaction: vi.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    $queryRaw: vi.fn(async () => [{ now: new Date('2026-12-04T00:00:00.000Z') }]),
    oAuthTransaction: tx.oAuthTransaction,
  } as unknown as PrismaService;
  const authConfig = config();
  const crypto = new OAuthCryptoService(authConfig);
  const browserBinding = new OAuthBrowserBindingService(authConfig, crypto);
  const service = new OAuthTransactionService(prisma, crypto, browserBinding, authConfig);
  return { service, crypto, browserBinding, rows, sessions, tx };
}

function cookieHeader(setCookie: string): string {
  return setCookie.split(';', 1)[0];
}

describe('OAuthTransactionService', () => {
  it('creates a SIGN_IN transaction without persisting raw security material', async () => {
    const fixture = createFixture();
    const now = new Date('2026-12-04T00:00:00.000Z');
    const result = await fixture.service.create({ provider: AuthProvider.GOOGLE, intent: OAuthIntent.SIGN_IN }, now);
    const row = fixture.rows[0];

    expect(result.intent).toBe(OAuthIntent.SIGN_IN);
    expect(result.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.pkceChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.expiresAt).toEqual(new Date('2026-12-04T00:10:00.000Z'));
    expect(row.initiatingSessionId).toBeNull();
    expect(row.stateHash).toBe(fixture.crypto.hash(result.state));
    expect(row.nonceHash).toBe(fixture.crypto.hash(result.nonce));
    expect(row.codeVerifierCiphertext).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(JSON.stringify(row)).not.toContain(result.state);
    expect(JSON.stringify(row)).not.toContain(result.nonce);
    expect(JSON.stringify(row)).not.toContain('verifier');
  });

  it('claims once, decrypts after claiming, and rejects replay', async () => {
    const fixture = createFixture();
    const now = new Date('2026-12-04T00:00:00.000Z');
    const created = await fixture.service.create({ provider: AuthProvider.GOOGLE, intent: OAuthIntent.SIGN_IN }, now);
    const claimed = await fixture.service.consume(
      created.state,
      AuthProvider.GOOGLE,
      cookieHeader(created.browserBindingCookie),
      undefined,
      now,
    );

    expect(claimed.transactionId).toBe(created.transactionId);
    expect(claimed.intent).toBe(OAuthIntent.SIGN_IN);
    expect(claimed.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await expect(fixture.service.consume(
      created.state,
      AuthProvider.GOOGLE,
      cookieHeader(created.browserBindingCookie),
      undefined,
      now,
    )).rejects.toBeInstanceOf(OAuthTransactionServiceError);
  });

  it('does not consume a transaction for an incorrect browser binding', async () => {
    const fixture = createFixture();
    const now = new Date('2026-12-04T00:00:00.000Z');
    const first = await fixture.service.create({ provider: AuthProvider.GOOGLE, intent: OAuthIntent.SIGN_IN }, now);
    const second = await fixture.service.create({ provider: AuthProvider.GOOGLE, intent: OAuthIntent.SIGN_IN }, now);

    await expect(fixture.service.consume(first.state, AuthProvider.GOOGLE, cookieHeader(second.browserBindingCookie), undefined, now))
      .rejects.toBeInstanceOf(OAuthTransactionServiceError);
    expect(fixture.rows[0].consumedAt).toBeNull();
  });

  it('requires the original recently authenticated session for LINK', async () => {
    const fixture = createFixture();
    const now = new Date('2026-12-04T00:00:00.000Z');
    fixture.sessions.set('session-1', {
      id: 'session-1',
      expiresAt: new Date('2026-12-04T01:00:00.000Z'),
      revokedAt: null,
      authenticatedAt: new Date('2026-12-03T23:55:00.000Z'),
    });
    fixture.sessions.set('session-2', { ...fixture.sessions.get('session-1'), id: 'session-2' });
    const created = await fixture.service.create({
      provider: AuthProvider.GOOGLE,
      intent: OAuthIntent.LINK,
      initiatingSessionId: 'session-1',
    }, now);

    await expect(fixture.service.consume(
      created.state,
      AuthProvider.GOOGLE,
      cookieHeader(created.browserBindingCookie),
      'session-2',
      now,
    )).rejects.toBeInstanceOf(OAuthTransactionServiceError);
    expect(fixture.rows[0].consumedAt).toBeNull();

    const claimed = await fixture.service.consume(
      created.state,
      AuthProvider.GOOGLE,
      cookieHeader(created.browserBindingCookie),
      'session-1',
      now,
    );
    expect(claimed.initiatingSessionId).toBe('session-1');
  });

  it.each([
    ['missing authentication', null],
    ['stale authentication', new Date('2026-12-03T23:49:59.999Z')],
    ['future authentication', new Date('2026-12-04T00:00:00.001Z')],
  ])('rejects LINK creation with %s', async (_label, authenticatedAt) => {
    const fixture = createFixture();
    const now = new Date('2026-12-04T00:00:00.000Z');
    fixture.sessions.set('session-1', {
      id: 'session-1',
      expiresAt: new Date('2026-12-04T01:00:00.000Z'),
      revokedAt: null,
      authenticatedAt,
    });
    await expect(fixture.service.create({
      provider: AuthProvider.GOOGLE,
      intent: OAuthIntent.LINK,
      initiatingSessionId: 'session-1',
    }, now)).rejects.toBeInstanceOf(OAuthTransactionServiceError);
  });

  it('enforces the exact expiry boundary and bounded cleanup', async () => {
    const fixture = createFixture();
    const now = new Date('2026-12-04T00:00:00.000Z');
    const created = await fixture.service.create({ provider: AuthProvider.GOOGLE, intent: OAuthIntent.SIGN_IN }, new Date(now.getTime() - 600_000));
    await expect(fixture.service.consume(
      created.state,
      AuthProvider.GOOGLE,
      cookieHeader(created.browserBindingCookie),
      undefined,
      now,
    )).rejects.toBeInstanceOf(OAuthTransactionServiceError);
    const cleanup = await fixture.service.cleanupExpired(now, 1);
    expect(cleanup).toEqual({ deletedCount: 1, batchSize: 1 });
    expect(fixture.rows).toHaveLength(0);
  });

  it('keeps cleanup available while OAuth is disabled but blocks lifecycle operations', async () => {
    const disabled = config(false);
    const crypto = new OAuthCryptoService(disabled);
    const browser = new OAuthBrowserBindingService(disabled, crypto);
    const prisma = {
      $queryRaw: vi.fn(async () => [{ now: new Date('2026-12-04T00:00:00.000Z') }]),
      oAuthTransaction: { deleteMany: vi.fn().mockResolvedValue({ count: 0 }) },
    } as unknown as PrismaService;
    const service = new OAuthTransactionService(prisma, crypto, browser, disabled);
    await expect(service.cleanupExpired()).resolves.toEqual({ deletedCount: 0, batchSize: 100 });
    await expect(service.create({ provider: AuthProvider.GOOGLE, intent: OAuthIntent.SIGN_IN })).rejects.toBeInstanceOf(OAuthTransactionServiceError);
  });

  it('uses stateHash as the encryption AAD binding', async () => {
    const fixture = createFixture();
    const now = new Date('2026-12-04T00:00:00.000Z');
    const created = await fixture.service.create({ provider: AuthProvider.GOOGLE, intent: OAuthIntent.SIGN_IN }, now);
    const row = fixture.rows[0];
    const stateHash = fixture.crypto.hash(created.state);
    expect(row.stateHash).toBe(stateHash);
    expect(() => fixture.crypto.decryptCodeVerifier(row.codeVerifierCiphertext, stateHash)).not.toThrow();
    expect(() => fixture.crypto.decryptCodeVerifier(row.codeVerifierCiphertext, fixture.crypto.hash('other-state')))
      .toThrow('could not be authenticated');
  });

  it('does not disclose state or binding values in generic failures', async () => {
    const fixture = createFixture();
    const created = await fixture.service.create({ provider: AuthProvider.GOOGLE, intent: OAuthIntent.SIGN_IN });
    try {
      await fixture.service.consume(created.state, AuthProvider.GOOGLE, `${OAUTH_BROWSER_BINDING_COOKIE}=invalid`, undefined);
    } catch (error) {
      expect((error as Error).message).not.toContain(created.state);
      expect((error as Error).message).not.toContain(created.browserBindingCookie);
      return;
    }
    throw new Error('Expected invalid browser binding to fail');
  });
});
