import { hashSessionToken, SessionTokenService } from './session-token.service.js';

describe('SessionTokenService', () => {
  it('generates a random token and stores only its SHA-256 hash', () => {
    const generated = new SessionTokenService().generate();

    expect(generated.token).toHaveLength(43);
    expect(generated.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(generated.tokenHash).toBe(hashSessionToken(generated.token));
    expect(generated.tokenHash).not.toContain(generated.token);
  });

  it('does not generate the same token twice', () => {
    const service = new SessionTokenService();

    expect(service.generate().token).not.toBe(service.generate().token);
  });
});
