import { CsrfService } from './csrf.service.js';

describe('CsrfService', () => {
  const service = new CsrfService({
    webOrigin: 'http://localhost:3000',
    csrfSigningKey: 'a'.repeat(32),
    sessionLifetimeSeconds: 2_592_000,
    isProduction: false,
    secureCookies: false,
    oauth: { enabled: false },
  });

  it('validates an anonymous token against its bootstrap binding', () => {
    const token = service.issue('anonymous', 'bootstrap-nonce', 600);

    expect(service.validate(token, 'anonymous', 'bootstrap-nonce')).toBe(true);
    expect(service.validate(token, 'anonymous', 'other-nonce')).toBe(false);
    expect(service.validate(token, 'session', 'bootstrap-nonce')).toBe(false);
  });

  it('rejects tampered tokens and malformed input', () => {
    const token = service.issue('session', 'session-id', 1800);
    const [payload, signature] = token.split('.');

    const replacement = signature.at(-1) === 'a' ? 'b' : 'a';
    expect(service.validate(`${payload}.${signature.slice(0, -1)}${replacement}`, 'session', 'session-id')).toBe(false);
    expect(service.validate('not-a-token', 'session', 'session-id')).toBe(false);
    expect(service.validate('', 'session', 'session-id')).toBe(false);
  });

  it('rejects expired tokens', () => {
    const token = service.issue('session', 'session-id', -1);

    expect(service.validate(token, 'session', 'session-id')).toBe(false);
  });
});
