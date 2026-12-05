import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AuthService } from './auth.service.js';
import { PasswordHashService } from './password-hash.service.js';
import { SessionTokenService } from './session-token.service.js';

const config = {
  webOrigin: 'http://localhost:3000',
  csrfSigningKey: 'a'.repeat(32),
  sessionLifetimeSeconds: 30 * 24 * 60 * 60,
  isProduction: false,
  secureCookies: false,
  oauth: { enabled: false as const },
};

function createService(prisma: object, passwordHashes: object = {}) {
  return new AuthService(
    prisma as PrismaService,
    passwordHashes as PasswordHashService,
    new SessionTokenService(),
    config,
  );
}

describe('AuthService nullable password compatibility', () => {
  it('returns generic credentials failure for a user without a password', async () => {
    const hash = vi.fn().mockResolvedValue('dummy-hash');
    const verify = vi.fn();
    const service = createService(
      { user: { findUnique: vi.fn().mockResolvedValue({ id: 'user-1', passwordHash: null }) } },
      { hash, verify },
    );

    await expect(service.signIn({ email: 'google@example.com', password: 'password' }))
      .rejects.toMatchObject({ response: { code: 'INVALID_CREDENTIALS' } });
    expect(hash).toHaveBeenCalledOnce();
    expect(verify).not.toHaveBeenCalled();
  });

  it('populates authenticatedAt only when issuing a new session', async () => {
    const sessionCreate = vi.fn().mockResolvedValue({ id: 'session-1' });
    const service = createService(
      {
        user: {
          findUnique: vi.fn().mockResolvedValue({
            id: 'user-1',
            email: 'user@example.com',
            displayName: 'User',
            passwordHash: 'stored-hash',
          }),
        },
        session: { create: sessionCreate },
      },
      { verify: vi.fn().mockResolvedValue(true) },
    );

    await service.signIn({ email: 'user@example.com', password: 'correct-password' });

    expect(sessionCreate).toHaveBeenCalledOnce();
    expect(sessionCreate.mock.calls[0][0].data.authenticatedAt).toBeInstanceOf(Date);
  });

  it('does not update authenticatedAt during ordinary session resolution', async () => {
    const findUnique = vi.fn().mockResolvedValue({
      id: 'session-1',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      authenticatedAt: null,
      user: { id: 'user-1', email: 'user@example.com', displayName: 'User' },
    });
    const sessionUpdate = vi.fn();
    const service = createService(
      { session: { findUnique, update: sessionUpdate } },
      {},
    );

    const context = await service.getContext({ headers: { cookie: 'projexa_session=token' } } as never);

    expect(findUnique).toHaveBeenCalledOnce();
    expect(context?.user.email).toBe('user@example.com');
    expect(sessionUpdate).not.toHaveBeenCalled();
  });

  it('updates authenticatedAt only after a successful password reauthentication', async () => {
    const sessionUpdate = vi.fn().mockResolvedValue({ count: 1 });
    const service = createService(
      {
        user: { findUnique: vi.fn().mockResolvedValue({ id: 'user-1', passwordHash: 'stored-hash' }) },
        session: { updateMany: sessionUpdate },
      },
      { verify: vi.fn().mockResolvedValue(true) },
    );

    await service.reauthenticate({ sessionId: 'session-1', user: { id: 'user-1', email: 'user@example.com', displayName: 'User' } }, 'correct-password');

    expect(sessionUpdate).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'session-1', userId: 'user-1' }),
      data: { authenticatedAt: expect.any(Date) },
    }));
  });
});
