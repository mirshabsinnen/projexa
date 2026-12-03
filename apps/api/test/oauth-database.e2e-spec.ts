import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { AuthProvider, OAuthIntent } from '../generated/prisma/enums.ts';
import { createApplication } from '../src/bootstrap.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { TEST_WEB_ORIGIN } from './support/e2e-config.js';

const API_PREFIX = '/api/v1';

describe('OAuth database integrity (PostgreSQL e2e)', () => {
  let app: INestApplication | undefined;
  let prisma: PrismaService | undefined;
  const createdUserIds = new Set<string>();
  const createdTransactionIds = new Set<string>();

  function getPrisma(): PrismaService {
    if (!prisma) throw new Error('OAuth database e2e Prisma service was not initialized');
    return prisma;
  }

  beforeAll(async () => {
    app = await createApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    try {
      const { validateTestDatabase } = await import('./support/test-database.mjs');
      await validateTestDatabase();
      const database = getPrisma();
      const transactionIds = [...createdTransactionIds];
      const userIds = [...createdUserIds];
      if (transactionIds.length > 0) {
        await database.oAuthTransaction.deleteMany({ where: { id: { in: transactionIds } } });
      }
      if (userIds.length > 0) {
        await database.session.deleteMany({ where: { userId: { in: userIds } } });
        await database.user.deleteMany({ where: { id: { in: userIds } } });
      }
    } finally {
      if (app) await app.close();
    }
  });

  it('creates a Google-only user without a password credential', async () => {
    const user = await createUser();

    expect(user.passwordHash).toBeNull();
    expect(user.emailVerifiedAt).toBeNull();
  });

  it('returns generic invalid credentials for a Google-only user', async () => {
    const user = await createUser();
    const agent = request.agent(app!.getHttpServer());
    const csrf = await getCsrf(agent);

    await agent
      .post(`${API_PREFIX}/auth/sign-in`)
      .set('Origin', TEST_WEB_ORIGIN)
      .set('X-CSRF-Token', csrf)
      .send({ email: user.email, password: 'correct horse battery staple' })
      .expect(401)
      .expect((response) => {
        expect(response.body).toEqual({
          code: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password',
        });
      });
  });

  it('enforces provider identity uniqueness and state uniqueness', async () => {
    const user = await createUser();
    await getPrisma().authAccount.create({
      data: {
        userId: user.id,
        provider: AuthProvider.GOOGLE,
        providerAccountId: `google-${randomUUID()}`,
      },
    });

    const account = await getPrisma().authAccount.findFirstOrThrow({ where: { userId: user.id } });
    await expectConstraintFailure(() =>
      getPrisma().authAccount.create({
        data: {
          userId: user.id,
          provider: AuthProvider.GOOGLE,
          providerAccountId: account.providerAccountId,
        },
      }), {
        prismaCode: 'P2002',
        sqlState: '23505',
        constraint: 'auth_accounts_provider_provider_account_id_key',
        fields: ['provider', 'provider_account_id'],
      },
    );

    const stateHash = `state-${randomUUID()}`;
    const first = await createTransaction({ stateHash });
    await expectConstraintFailure(() => createTransaction({ stateHash }), {
      prismaCode: 'P2002',
      sqlState: '23505',
      constraint: 'oauth_transactions_state_hash_key',
      fields: ['state_hash'],
    });
    expect(first.stateHash).toBe(stateHash);
  });

  it('allows a SIGN_IN transaction without an initiating session', async () => {
    const transaction = await createTransaction({ intent: OAuthIntent.SIGN_IN });
    expect(transaction.initiatingSessionId).toBeNull();
  });

  it('rejects a SIGN_IN transaction with an initiating session', async () => {
    const session = await createSession();
    await expectConstraintFailure(() =>
      createTransaction({
        intent: OAuthIntent.SIGN_IN,
        initiatingSessionId: session.id,
      }),
      {
        prismaCode: 'P2004',
        sqlState: '23514',
        constraint: 'oauth_transactions_intent_session_check',
        fields: ['intent', 'initiating_session_id'],
      },
    );
  });

  it('allows a LINK transaction with an existing initiating session', async () => {
    const session = await createSession();
    const transaction = await createTransaction({
      intent: OAuthIntent.LINK,
      initiatingSessionId: session.id,
    });
    expect(transaction.initiatingSessionId).toBe(session.id);
  });

  it('rejects LINK transactions without an initiating session', async () => {
    await expectConstraintFailure(() => createTransaction({ intent: OAuthIntent.LINK }), {
      prismaCode: 'P2004',
      sqlState: '23514',
      constraint: 'oauth_transactions_intent_session_check',
      fields: ['intent', 'initiating_session_id'],
    });
  });

  it('rejects a transaction that references a nonexistent initiating session', async () => {
    await expectConstraintFailure(() =>
      createTransaction({
        intent: OAuthIntent.LINK,
        initiatingSessionId: randomUUID(),
      }),
      {
        prismaCode: 'P2003',
        sqlState: '23503',
        constraint: 'oauth_transactions_initiating_session_id_fkey',
        fields: ['initiating_session_id'],
      },
    );
  });

  it('cascades transactions from deleted sessions and accounts from deleted users', async () => {
    const user = await createUser();
    const session = await createSession(user.id);
    const transaction = await createTransaction({
      intent: OAuthIntent.LINK,
      initiatingSessionId: session.id,
    });
    await getPrisma().authAccount.create({
      data: {
        userId: user.id,
        provider: AuthProvider.GOOGLE,
        providerAccountId: `google-${randomUUID()}`,
      },
    });

    await getPrisma().session.delete({ where: { id: session.id } });
    expect(await getPrisma().oAuthTransaction.findUnique({ where: { id: transaction.id } })).toBeNull();

    await getPrisma().user.delete({ where: { id: user.id } });
    expect(await getPrisma().authAccount.findFirst({ where: { userId: user.id } })).toBeNull();
  });

  async function createUser() {
    const user = await getPrisma().user.create({
      data: {
        email: `${randomUUID()}@example.com`,
        passwordHash: null,
        displayName: 'Google Test User',
      },
    });
    createdUserIds.add(user.id);
    return user;
  }

  async function createSession(userId?: string) {
    const user = userId ? { id: userId } : await createUser();
    return getPrisma().session.create({
      data: {
        userId: user.id,
        tokenHash: randomUUID().replaceAll('-', '').padEnd(64, '0'),
        expiresAt: new Date(Date.now() + 600_000),
        authenticatedAt: new Date(),
      },
    });
  }

  async function createTransaction(input: {
    intent?: OAuthIntent;
    initiatingSessionId?: string;
    stateHash?: string;
  }) {
    const transaction = await getPrisma().oAuthTransaction.create({
      data: {
        provider: AuthProvider.GOOGLE,
        intent: input.intent ?? OAuthIntent.SIGN_IN,
        stateHash: input.stateHash ?? `state-${randomUUID()}`,
        nonceHash: `nonce-${randomUUID()}`,
        browserBindingHash: `browser-${randomUUID()}`,
        codeVerifierCiphertext: 'test-ciphertext',
        initiatingSessionId: input.initiatingSessionId,
        expiresAt: new Date(Date.now() + 600_000),
      },
    });
    createdTransactionIds.add(transaction.id);
    return transaction;
  }

  async function getCsrf(agent: ReturnType<typeof request.agent>): Promise<string> {
    const response = await agent.get(`${API_PREFIX}/auth/csrf`).expect(200);
    return response.body.csrfToken as string;
  }

  async function expectConstraintFailure(
    operation: () => Promise<unknown>,
    expected: { prismaCode: string; sqlState: string; constraint: string; fields: string[] },
  ): Promise<void> {
    let caught: unknown;
    try {
      await operation();
    } catch (error) {
      caught = error;
    }

    if (caught === undefined) {
      throw new Error(`Expected database constraint ${expected.constraint} to reject`);
    }

    const details = collectErrorStrings(caught);
    const matchedCode = details.some((value) => value === expected.prismaCode);
    const matchedSqlState = details.some((value) => value.includes(expected.sqlState));
    const matchedConstraint = details.some((value) => value.includes(expected.constraint));
    const matchedFields = expected.fields.every((field) =>
      details.some((value) => value.includes(field)),
    );

    expect(matchedCode || matchedSqlState).toBe(true);
    if (details.some((value) => value.toLowerCase().includes('constraint'))) {
      expect(matchedConstraint || matchedFields).toBe(true);
    }
  }

  function collectErrorStrings(value: unknown, depth = 0): string[] {
    if (depth > 5 || value === null || value === undefined) return [];
    if (typeof value === 'string') return [value];
    if (typeof value !== 'object') return [];

    const object = value as Record<string, unknown>;
    return Object.entries(object).flatMap(([key, nested]) => {
      if (!['code', 'sqlState', 'constraint', 'message', 'meta', 'cause', 'driverAdapterError'].includes(key)) {
        return [];
      }
      return collectErrorStrings(nested, depth + 1);
    });
  }
});
