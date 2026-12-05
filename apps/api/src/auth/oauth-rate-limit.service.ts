import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { Request } from 'express';

type OAuthOperation = 'initiation' | 'callback';

interface Counter { count: number; expiresAt: number }

@Injectable()
export class OAuthRateLimitService {
  private readonly counters = new Map<string, Counter>();
  private readonly limits: Record<OAuthOperation, number> = { initiation: 20, callback: 30 };
  private readonly windowMs = 10 * 60 * 1000;

  check(request: Request, operation: OAuthOperation): void {
    const now = Date.now();
    if (this.counters.size > 2048) this.prune(now);
    const address = request.ip || request.socket.remoteAddress || 'unknown';
    const key = `${operation}:${address}`;
    const current = this.counters.get(key);
    if (!current || current.expiresAt <= now) {
      this.counters.set(key, { count: 1, expiresAt: now + this.windowMs });
      return;
    }
    if (current.count >= this.limits[operation]) throw new HttpException({ code: 'AUTH_RATE_LIMITED', message: 'Too many authentication attempts' }, HttpStatus.TOO_MANY_REQUESTS);
    current.count += 1;
  }

  private prune(now: number): void {
    for (const [key, counter] of this.counters) if (counter.expiresAt <= now) this.counters.delete(key);
  }
}
