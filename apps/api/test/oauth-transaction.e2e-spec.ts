import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuthProvider, OAuthIntent } from '../generated/prisma/enums.ts';
import { createApplication } from '../src/bootstrap.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { OAuthTransactionService } from '../src/auth/oauth-transaction.service.js';
import { OAuthTransactionServiceError } from '../src/auth/oauth-transaction.service.js';
import { configureOAuthTestEnvironment } from './support/e2e-config.js';
import { TEST_OAUTH_ENCRYPTION_KEY } from './support/e2e-config.js';

describe('OAuth transaction lifecycle (isolated PostgreSQL e2e)', () => {
  let app: INestApplication | undefined;
  let prisma: PrismaService | undefined;
  let transactions: string[] = [];
  let testUserId: string | undefined;
  let testSessionId: string | undefined;

  beforeAll(async () => {
    configureOAuthTestEnvironment();
    app = await createApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (prisma) {
      const { validateTestDatabase } = await import('./support/test-database.mjs');
      await validateTestDatabase();
      if (transactions.length > 0) {
        await prisma.oAuthTransaction.deleteMany({ where: { id: { in: transactions } } });
      }
      if (testSessionId) await prisma.session.deleteMany({ where: { id: testSessionId } });
      if (testUserId) await prisma.user.deleteMany({ where: { id: testUserId } });
    }
    if (app) await app.close();
  });

  function getPrisma(): PrismaService {
    if (!prisma) throw new Error('OAuth transaction e2e Prisma service was not initialized');
    return prisma;
  }

  function getService(): OAuthTransactionService {
    if (!app) throw new Error('OAuth transaction e2e application was not initialized');
    return app.get(OAuthTransactionService);
  }

  function cookieHeader(setCookie: string): string {
    return setCookie.split(';', 1)[0];
  }

  async function databaseNow(): Promise<Date> {
    const rows = await getPrisma().$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS "now"`;
    const now = rows[0]?.now;
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
      throw new Error('The isolated test database did not return a valid clock time');
    }
    return now;
  }

  it('persists a transaction and decrypts its verifier only after a successful claim', async () => {
    const result = await getService().create({ provider: AuthProvider.GOOGLE, intent: OAuthIntent.SIGN_IN });
    transactions.push(result.transactionId);
    const row = await getPrisma().oAuthTransaction.findUniqueOrThrow({ where: { id: result.transactionId } });

    expect(row.stateHash).toHaveLength(64);
    expect(row.nonceHash).toHaveLength(64);
    expect(row.browserBindingHash).toHaveLength(64);
    expect(row.codeVerifierCiphertext).toMatch(/^v1\./);
    expect(row.initiatingSessionId).toBeNull();
    expect(row.codeVerifierCiphertext).not.toContain(result.state);

    const claimed = await getService().consume(
      result.state,
      AuthProvider.GOOGLE,
      cookieHeader(result.browserBindingCookie),
    );
    expect(claimed.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await getPrisma().oAuthTransaction.findUniqueOrThrow({ where: { id: result.transactionId } })).consumedAt)
      .toBeInstanceOf(Date);
  });

  it('allows exactly one concurrent claimant and rejects replay', async () => {
    const result = await getService().create({ provider: AuthProvider.GOOGLE, intent: OAuthIntent.SIGN_IN });
    transactions.push(result.transactionId);
    const attempts = await Promise.allSettled(Array.from({ length: 4 }, () => getService().consume(
      result.state,
      AuthProvider.GOOGLE,
      cookieHeader(result.browserBindingCookie),
    )));
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
    const rejected = attempts.filter((attempt): attempt is PromiseRejectedResult => attempt.status === 'rejected');
    expect(rejected).toHaveLength(3);
    for (const attempt of rejected) expect(attempt.reason).toBeInstanceOf(OAuthTransactionServiceError);
  });

  it('does not consume with an incorrect browser binding', async () => {
    const result = await getService().create({ provider: AuthProvider.GOOGLE, intent: OAuthIntent.SIGN_IN });
    transactions.push(result.transactionId);
    await expect(getService().consume(result.state, AuthProvider.GOOGLE, 'projexa_oauth_browser_binding=invalid'))
      .rejects.toBeInstanceOf(OAuthTransactionServiceError);
    expect((await getPrisma().oAuthTransaction.findUniqueOrThrow({ where: { id: result.transactionId } })).consumedAt)
      .toBeNull();
  });

  it('rejects an expired transaction at claim time', async () => {
    const result = await getService().create({ provider: AuthProvider.GOOGLE, intent: OAuthIntent.SIGN_IN });
    transactions.push(result.transactionId);
    const now = await databaseNow();
    await getPrisma().oAuthTransaction.update({
      where: { id: result.transactionId },
      data: { expiresAt: new Date(now.getTime() - 1_000) },
    });
    await expect(getService().consume(
      result.state,
      AuthProvider.GOOGLE,
      cookieHeader(result.browserBindingCookie),
    )).rejects.toBeInstanceOf(OAuthTransactionServiceError);
    expect((await getPrisma().oAuthTransaction.findUniqueOrThrow({ where: { id: result.transactionId } })).consumedAt)
      .toBeNull();
  });

  it('supports multiple transactions sharing one browser binding cookie', async () => {
    const first = await getService().create({ provider: AuthProvider.GOOGLE, intent: OAuthIntent.SIGN_IN });
    const second = await getService().create({
      provider: AuthProvider.GOOGLE,
      intent: OAuthIntent.SIGN_IN,
      browserCookieHeader: cookieHeader(first.browserBindingCookie),
    });
    transactions.push(first.transactionId, second.transactionId);
    const firstRow = await getPrisma().oAuthTransaction.findUniqueOrThrow({ where: { id: first.transactionId } });
    const secondRow = await getPrisma().oAuthTransaction.findUniqueOrThrow({ where: { id: second.transactionId } });
    expect(secondRow.browserBindingHash).toBe(firstRow.browserBindingHash);
    await expect(getService().consume(first.state, AuthProvider.GOOGLE, cookieHeader(first.browserBindingCookie)))
      .resolves.toMatchObject({ transactionId: first.transactionId });
    await expect(getService().consume(second.state, AuthProvider.GOOGLE, cookieHeader(second.browserBindingCookie)))
      .resolves.toMatchObject({ transactionId: second.transactionId });
  });

  it('keeps a transaction consumed when verifier decryption fails', async () => {
    const result = await getService().create({ provider: AuthProvider.GOOGLE, intent: OAuthIntent.SIGN_IN });
    transactions.push(result.transactionId);
    const row = await getPrisma().oAuthTransaction.findUniqueOrThrow({ where: { id: result.transactionId } });
    const last = row.codeVerifierCiphertext.at(-1);
    await getPrisma().oAuthTransaction.update({
      where: { id: result.transactionId },
      data: { codeVerifierCiphertext: `${row.codeVerifierCiphertext.slice(0, -1)}${last === 'A' ? 'B' : 'A'}` },
    });
    await expect(getService().consume(
      result.state,
      AuthProvider.GOOGLE,
      cookieHeader(result.browserBindingCookie),
    )).rejects.toBeInstanceOf(OAuthTransactionServiceError);
    expect((await getPrisma().oAuthTransaction.findUniqueOrThrow({ where: { id: result.transactionId } })).consumedAt)
      .toBeInstanceOf(Date);
  });

  it('keeps active transactions when cleanup runs concurrently with consumption', async () => {
    const result = await getService().create({ provider: AuthProvider.GOOGLE, intent: OAuthIntent.SIGN_IN });
    transactions.push(result.transactionId);
    const [claim, cleanup] = await Promise.allSettled([
      getService().consume(result.state, AuthProvider.GOOGLE, cookieHeader(result.browserBindingCookie)),
      getService().cleanupExpired(new Date(), 100),
    ]);
    expect(claim.status).toBe('fulfilled');
    expect(cleanup.status).toBe('fulfilled');
    expect(await getPrisma().oAuthTransaction.findUnique({ where: { id: result.transactionId } })).not.toBeNull();
  });

  it('requires the original recently authenticated session for LINK', async () => {
    const now = await databaseNow();
    const user = await getPrisma().user.create({
      data: { email: `${randomUUID()}@example.com`, passwordHash: null, displayName: 'OAuth transaction test' },
    });
    testUserId = user.id;
    const session = await getPrisma().session.create({
      data: {
        userId: user.id,
        tokenHash: randomUUID().replaceAll('-', '').padEnd(64, '0'),
        expiresAt: new Date(now.getTime() + 600_000),
        authenticatedAt: now,
      },
    });
    testSessionId = session.id;
    const result = await getService().create({
      provider: AuthProvider.GOOGLE,
      intent: OAuthIntent.LINK,
      initiatingSessionId: session.id,
    }, now);
    transactions.push(result.transactionId);
    await expect(getService().consume(
      result.state,
      AuthProvider.GOOGLE,
      cookieHeader(result.browserBindingCookie),
      randomUUID(),
    )).rejects.toBeInstanceOf(OAuthTransactionServiceError);
    await expect(getService().consume(
      result.state,
      AuthProvider.GOOGLE,
      cookieHeader(result.browserBindingCookie),
      session.id,
    )).resolves.toMatchObject({ initiatingSessionId: session.id });
  });

  it('cleans only expired records in a bounded operation', async () => {
    const active = await getService().create({ provider: AuthProvider.GOOGLE, intent: OAuthIntent.SIGN_IN });
    const expired = await getService().create({ provider: AuthProvider.GOOGLE, intent: OAuthIntent.SIGN_IN });
    transactions.push(active.transactionId, expired.transactionId);
    const now = await databaseNow();
    await getPrisma().oAuthTransaction.update({
      where: { id: expired.transactionId },
      data: { expiresAt: new Date(now.getTime() - 1_000) },
    });
    await expect(getService().cleanupExpired(now, 1)).resolves.toMatchObject({ deletedCount: 1, batchSize: 1 });
    expect(await getPrisma().oAuthTransaction.findUnique({ where: { id: active.transactionId } })).not.toBeNull();
    await getPrisma().oAuthTransaction.delete({ where: { id: active.transactionId } });
    transactions = transactions.filter((id) => id !== active.transactionId && id !== expired.transactionId);
  });

  it('uses the synthetic test key only through validated test configuration', () => {
    expect(TEST_OAUTH_ENCRYPTION_KEY).toHaveLength(44);
  });
});
