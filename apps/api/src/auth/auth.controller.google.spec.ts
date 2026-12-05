import { describe, expect, it, vi } from 'vitest';
import { AuthController } from './auth.controller.js';

function controller(google: object, enabled = true) {
  const provider = { isEnabled: vi.fn().mockReturnValue(enabled), ...google };
  return new AuthController(
    { getContext: vi.fn().mockResolvedValue(null) } as never,
    {} as never,
    provider as never,
    { check: vi.fn() } as never,
    { webOrigin: 'http://localhost:3000', secureCookies: false, sessionLifetimeSeconds: 3600, oauth: { enabled: true, redirectUri: 'http://localhost:3001/api/v1/auth/google/callback' } } as never,
  );
}

describe('Google OAuth callback routing', () => {
  it('accepts Google standard callback parameters beyond state and code', async () => {
    const complete = vi.fn().mockResolvedValue({ intent: 'SIGN_IN', user: { id: 'u', email: 'a@b.test', displayName: 'A' }, token: 'session' });
    const response = { redirect: vi.fn(), append: vi.fn() };
    const request = { headers: { cookie: undefined } } as never;

    await controller({ complete }).googleCallback(request, response as never, {
      state: 'state', code: 'code', scope: 'openid email profile', authuser: '0', prompt: 'consent', hd: undefined,
    });

    expect(complete).toHaveBeenCalledOnce();
    expect(response.redirect).toHaveBeenCalledWith('http://localhost:3000/dashboard?oauth=success');
  });

  it('ignores unexpected noncritical callback parameters', async () => {
    const complete = vi.fn().mockResolvedValue({ intent: 'SIGN_IN', user: { id: 'u', email: 'a@b.test', displayName: 'A' }, token: 'session' });
    const response = { redirect: vi.fn(), append: vi.fn() };

    await controller({ complete }).googleCallback({ headers: {}, originalUrl: '/api/v1/auth/google/callback?state=state&code=code&unexpected=value' } as never, response as never, {});

    expect(complete).toHaveBeenCalledOnce();
    expect(response.redirect).toHaveBeenCalledWith('http://localhost:3000/dashboard?oauth=success');
  });

  it('rejects duplicated security-critical parameters and conflicting responses', async () => {
    const complete = vi.fn();
    const response = { redirect: vi.fn() };
    const instance = controller({ complete });

    await instance.googleCallback({ headers: {}, originalUrl: '/api/v1/auth/google/callback?state=a&state=b&code=c' } as never, response as never, {});
    expect(response.redirect).toHaveBeenLastCalledWith('http://localhost:3000/sign-in?oauth=invalid_callback');
    await instance.googleCallback({ headers: {}, originalUrl: '/api/v1/auth/google/callback?state=a&code=c&error=access_denied' } as never, response as never, {});
    expect(response.redirect).toHaveBeenLastCalledWith('http://localhost:3000/sign-in?oauth=invalid_callback');
    expect(complete).not.toHaveBeenCalled();
  });

  it('handles provider cancellation with a valid state and ignores empty optional values', async () => {
    const complete = vi.fn();
    const response = { redirect: vi.fn() };
    await controller({ complete }).googleCallback({ headers: {}, originalUrl: '/api/v1/auth/google/callback?state=a&error=access_denied&scope=&unknown=' } as never, response as never, {});
    expect(response.redirect).toHaveBeenCalledWith('http://localhost:3000/sign-in?oauth=cancelled');
    expect(complete).not.toHaveBeenCalled();
  });

  it('returns OAuth controls as unavailable when the feature is disabled', async () => {
    const instance = controller({}, false);
    await expect(instance.googleSignIn({ headers: {} } as never, {} as never)).rejects.toMatchObject({ status: 404 });
  });
});
