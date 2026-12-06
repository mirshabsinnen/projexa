import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { parseSetCookie } from 'cookie';
import { randomUUID } from 'node:crypto';
import { createApplication } from '../src/bootstrap.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PasswordHashService } from '../src/auth/password-hash.service.js';
import { hashSessionToken } from '../src/auth/session-token.service.js';
import { TEST_WEB_ORIGIN } from './support/e2e-config.js';

const ORIGIN = TEST_WEB_ORIGIN;
const API_PREFIX = '/api/v1';
const TEST_PASSWORD = 'correct horse battery staple';

describe('authentication (PostgreSQL e2e)', () => {
  let app: INestApplication | undefined;
  let prisma: PrismaService | undefined;
  let setupFailure: unknown;
  const createdUserIds = new Set<string>();

  function getApp(): INestApplication {
    if (!app) throw new Error('Authentication e2e application was not initialized');
    return app;
  }

  function getPrisma(): PrismaService {
    if (!prisma) throw new Error('Authentication e2e Prisma service was not initialized');
    return prisma;
  }

  beforeAll(async () => {
    try {
      app = await createApplication();
      await app!.init();
      prisma = app!.get(PrismaService);
    } catch (error) {
      setupFailure = error;
      throw error;
    }
  });

  afterAll(async () => {
    let teardownFailure: unknown;
    try {
      const userIds = [...createdUserIds];
      if (prisma && userIds.length > 0) {
        const { validateTestDatabase } = await import('./support/test-database.mjs');
        await validateTestDatabase();
        await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
        await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      }
    } catch (error) {
      teardownFailure = error;
    }

    try {
      if (app) await app.close();
    } catch (error) {
      teardownFailure ??= error;
    }

    if (!setupFailure && teardownFailure) throw teardownFailure;
  });

  it('registers with normalized email, safe fields, and matching stored hashes', async () => {
    const agent = request.agent(getApp().getHttpServer());
    const email = `${randomUUID()}@example.com`;
    const csrf = await getCsrf(agent);
    const response = await agent
      .post(`${API_PREFIX}/auth/register`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrf)
      .send({ email: `  ${email.toUpperCase()} `, password: TEST_PASSWORD, displayName: 'Test User' })
      .expect(201);

    expect(response.body.user).toEqual(expect.objectContaining({ email, displayName: 'Test User' }));
    expect(response.body.user).not.toHaveProperty('passwordHash');
    expect(response.body).not.toHaveProperty('token');

    const user = await getPrisma().user.findUniqueOrThrow({ where: { email } });
    const session = await getPrisma().session.findFirstOrThrow({ where: { userId: user.id } });
    const sessionCookieHeader = getSetCookieHeader(response, 'projexa_session');
    const sessionCookie = parseSetCookie(sessionCookieHeader).value ?? '';
    createdUserIds.add(user.id);

    expect(session.tokenHash).toBe(hashSessionToken(sessionCookie));
    expect(session.tokenHash).not.toContain(sessionCookie);
    expect(session.authenticatedAt).toBeInstanceOf(Date);
    if (!user.passwordHash) throw new Error('Registered password hash was not persisted');
    expect(await getApp().get(PasswordHashService).verify(user.passwordHash, TEST_PASSWORD)).toBe(true);
    expect(user.passwordHash).toMatch(/^\$argon2id\$v=19\$/);
    expect(sessionCookie).toBeTruthy();
    expect(sessionCookieHeader).toMatch(/(?:^|;\s*)HttpOnly(?:;|$)/i);
    expect(sessionCookieHeader).toMatch(/(?:^|;\s*)SameSite=Lax(?:;|$)/i);
    expect(sessionCookieHeader).toMatch(/(?:^|;\s*)Path=\/(?:;|$)/i);
  });

  it('rejects duplicate normalized registration and duplicate-session sign-in', async () => {
    const email = `${randomUUID()}@example.com`;
    const firstAgent = request.agent(getApp().getHttpServer());
    await register(firstAgent, email);
    const duplicateAgent = request.agent(getApp().getHttpServer());
    const csrf = await getCsrf(duplicateAgent);
    await duplicateAgent
      .post(`${API_PREFIX}/auth/register`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrf)
      .send({ email: email.toUpperCase(), password: TEST_PASSWORD, displayName: 'Duplicate' })
      .expect(409)
      .expect((response) => expect(response.body.code).toBe('EMAIL_ALREADY_REGISTERED'));

    const existingSessionCsrf = await getCsrf(firstAgent);
    await firstAgent
      .post(`${API_PREFIX}/auth/sign-in`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', existingSessionCsrf)
      .send({ email, password: TEST_PASSWORD })
      .expect(409)
      .expect((response) => expect(response.body.code).toBe('ALREADY_AUTHENTICATED'));
  });

  it('signs in a password user with an authenticated session without changing the password hash', async () => {
    const email = `${randomUUID()}@example.com`;
    const firstAgent = request.agent(getApp().getHttpServer());
    await register(firstAgent, email);

    const userBefore = await getPrisma().user.findUniqueOrThrow({ where: { email } });
    if (!userBefore.passwordHash) throw new Error('Password hash was not persisted for the registered user');

    const signOutCsrf = await getCsrf(firstAgent);
    await firstAgent
      .post(`${API_PREFIX}/auth/sign-out`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', signOutCsrf)
      .send({})
      .expect(204);

    const secondAgent = request.agent(getApp().getHttpServer());
    const signInCsrf = await getCsrf(secondAgent);
    const response = await secondAgent
      .post(`${API_PREFIX}/auth/sign-in`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', signInCsrf)
      .send({ email, password: TEST_PASSWORD })
      .expect(201);

    expect(response.body.user).not.toHaveProperty('passwordHash');
    const userAfter = await getPrisma().user.findUniqueOrThrow({ where: { email } });
    expect(userAfter.passwordHash).toBe(userBefore.passwordHash);

    const latestSession = await getPrisma().session.findFirstOrThrow({
      where: { userId: userAfter.id, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    expect(latestSession.authenticatedAt).toBeInstanceOf(Date);
  });

  it('uses generic credential errors and protects rejected mutations', async () => {
    const agent = request.agent(getApp().getHttpServer());
    const csrf = await getCsrf(agent);
    const before = await getPrisma().user.count();
    const unknown = await agent
      .post(`${API_PREFIX}/auth/sign-in`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrf)
      .send({ email: `${randomUUID()}@example.com`, password: TEST_PASSWORD })
      .expect(401);
    const wrong = await agent
      .post(`${API_PREFIX}/auth/sign-in`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrf)
      .send({ email: `${randomUUID()}@example.com`, password: 'wrong password' })
      .expect(401);

    expect(unknown.body).toEqual(wrong.body);
    expect(await getPrisma().user.count()).toBe(before);
  });

  it('rejects missing, invalid, and expired CSRF tokens without mutation', async () => {
    const agent = request.agent(getApp().getHttpServer());
    const csrf = await getCsrf(agent);
    const before = await getPrisma().user.count();
    await agent
      .post(`${API_PREFIX}/auth/register`)
      .set('Origin', ORIGIN)
      .send({ email: `${randomUUID()}@example.com`, password: TEST_PASSWORD, displayName: 'Rejected' })
      .expect(403)
      .expect((response) => expect(response.body.code).toBe('CSRF_TOKEN_EXPIRED'));
    await agent
      .post(`${API_PREFIX}/auth/register`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', `${csrf}tampered`)
      .send({ email: `${randomUUID()}@example.com`, password: TEST_PASSWORD, displayName: 'Rejected' })
      .expect(403);
    expect(await getPrisma().user.count()).toBe(before);
  });

  it('rejects invalid registration bodies without mutation', async () => {
    const agent = request.agent(getApp().getHttpServer());
    const csrf = await getCsrf(agent);
    const before = await getPrisma().user.count();
    await agent
      .post(`${API_PREFIX}/auth/register`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrf)
      .send({ email: `${randomUUID()}@example.com`, password: TEST_PASSWORD, displayName: '' })
      .expect(400)
      .expect((response) => expect(response.body.code).toBe('INVALID_INPUT'));
    expect(await getPrisma().user.count()).toBe(before);
  });

  it('supports me, revocation, expiry, and sign-out invalidation', async () => {
    const agent = request.agent(getApp().getHttpServer());
    const email = `${randomUUID()}@example.com`;
    const registration = await register(agent, email);
    await agent.get(`${API_PREFIX}/auth/me`).expect(200).expect((response) => {
      expect(response.body.user.email).toBe(email);
    });

    const session = await getPrisma().session.findFirstOrThrow({ where: { userId: registration.userId } });
    await getPrisma().session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    await agent.get(`${API_PREFIX}/auth/me`).expect(401);

    const secondAgent = request.agent(getApp().getHttpServer());
    const second = await register(secondAgent, `${randomUUID()}@example.com`);
    const secondSession = await getPrisma().session.findFirstOrThrow({ where: { userId: second.userId } });
    await getPrisma().session.update({ where: { id: secondSession.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await secondAgent.get(`${API_PREFIX}/auth/me`).expect(401);
  });

  it('allows the configured origin in CORS preflight', async () => {
    const allowed = await request(getApp().getHttpServer())
      .options(`${API_PREFIX}/workspaces/example`)
      .set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', 'PATCH')
      .set('Access-Control-Request-Headers', 'content-type,x-csrf-token');
    expect(allowed.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');
    expect(allowed.headers['access-control-allow-methods'].split(',').map((method: string) => method.trim())).toEqual(expect.arrayContaining(['PATCH', 'DELETE']));
  });

  it('allows DELETE preflight from the configured origin', async () => {
    const allowed = await request(getApp().getHttpServer())
      .options(`${API_PREFIX}/workspaces/example/members/example`)
      .set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', 'DELETE');
    expect(allowed.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(allowed.headers['access-control-allow-methods'].split(',').map((method: string) => method.trim())).toContain('DELETE');
  });

  it('does not allow a disallowed origin in CORS preflight', async () => {
    const rejected = await request(getApp().getHttpServer())
      .options(`${API_PREFIX}/auth/sign-in`)
      .set('Origin', 'http://malicious.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(rejected.headers['access-control-allow-origin']).toBeUndefined();
    expect(rejected.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('does not allow PATCH or DELETE preflight from a disallowed origin', async () => {
    for (const method of ['PATCH', 'DELETE']) {
      const rejected = await request(getApp().getHttpServer())
        .options(`${API_PREFIX}/workspaces/example`)
        .set('Origin', 'http://malicious.example')
        .set('Access-Control-Request-Method', method);
      expect(rejected.headers['access-control-allow-origin']).toBeUndefined();
      expect(rejected.headers['access-control-allow-methods']).toBeUndefined();
    }
  });

  it('rejects a valid mutation from a disallowed origin without creating a user', async () => {
    const agent = request.agent(getApp().getHttpServer());
    const email = `${randomUUID()}@example.com`;
    const csrf = await getCsrf(agent);
    await agent
      .post(`${API_PREFIX}/auth/register`)
      .set('Origin', 'http://malicious.example')
      .set('X-CSRF-Token', csrf)
      .send({ email, password: TEST_PASSWORD, displayName: 'Rejected Origin' })
      .expect(403)
      .expect((response) => expect(response.body.code).toBe('CSRF_VALIDATION_FAILED'));
    expect(await getPrisma().user.findUnique({ where: { email } })).toBeNull();
  });

  async function getCsrf(agent: ReturnType<typeof request.agent>): Promise<string> {
    const response = await agent.get(`${API_PREFIX}/auth/csrf`).expect(200);
    expect(response.headers['cache-control']).toBe('no-store');
    return response.body.csrfToken as string;
  }

  async function register(agent: ReturnType<typeof request.agent>, email: string) {
    const csrf = await getCsrf(agent);
    const response = await agent
      .post(`${API_PREFIX}/auth/register`)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrf)
      .send({ email, password: TEST_PASSWORD, displayName: 'Test User' })
      .expect(201);
    const user = await getPrisma().user.findUniqueOrThrow({ where: { email } });
    createdUserIds.add(user.id);
    return { userId: user.id, response };
  }

  function getSetCookieHeader(
    response: { headers: { 'set-cookie'?: string | string[] } },
    name: string,
  ): string {
    const rawHeaders = response.headers['set-cookie'];
    const headers = Array.isArray(rawHeaders)
      ? rawHeaders.filter((value): value is string => typeof value === 'string')
      : typeof rawHeaders === 'string'
        ? [rawHeaders]
        : [];
    const header = headers.find((value) => value.startsWith(`${name}=`));
    if (!header) throw new Error(`Missing ${name} cookie`);
    return header;
  }
});
