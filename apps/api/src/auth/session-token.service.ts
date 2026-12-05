import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';

export interface GeneratedSessionToken {
  token: string;
  tokenHash: string;
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

@Injectable()
export class SessionTokenService {
  generate(): GeneratedSessionToken {
    const token = randomBytes(32).toString('base64url');
    return { token, tokenHash: hashSessionToken(token) };
  }
}
