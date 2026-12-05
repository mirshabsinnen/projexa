import { describe, expect, it } from 'vitest';
import { AuthProvider, OAuthIntent } from '../../generated/prisma/enums.ts';

describe('generated Prisma OAuth enums', () => {
  it('exports runtime values for OAuth database tests', () => {
    expect(AuthProvider.GOOGLE).toBe('GOOGLE');
    expect(OAuthIntent.SIGN_IN).toBe('SIGN_IN');
    expect(OAuthIntent.LINK).toBe('LINK');
  });
});
