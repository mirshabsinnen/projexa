import { PasswordHashService } from './password-hash.service.js';

describe('PasswordHashService', () => {
  it('hashes and verifies a password without returning the password', async () => {
    const service = new PasswordHashService();
    const password = 'correct horse battery staple';
    const passwordHash = await service.hash(password);

    expect(passwordHash).toMatch(/^\$argon2id\$v=19\$/);
    expect(passwordHash).not.toContain(password);
    expect(await service.verify(passwordHash, password)).toBe(true);
    expect(await service.verify(passwordHash, 'wrong password')).toBe(false);
  }, 30_000);

  it('rejects malformed password hashes without throwing', async () => {
    await expect(
      new PasswordHashService().verify('not-an-argon2-hash', 'password'),
    ).resolves.toBe(false);
  });
});
