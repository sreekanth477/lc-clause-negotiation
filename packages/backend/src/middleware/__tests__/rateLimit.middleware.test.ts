import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createRateLimiter } from '../rateLimit.middleware';
import { UserRole } from '@lc-copilot/shared';

describe('rateLimit.middleware', () => {
  it('enforces request cap, returns standard RateLimit headers, and responds 429 on overflow', async () => {
    const app = express();
    const limiter = createRateLimiter({
      windowMs: 60_000,
      max: 2,
      message: 'Rate limit exceeded for test endpoint.',
      keyByUser: false,
    });

    app.get('/limited', limiter, (_req, res) => {
      res.json({ ok: true });
    });

    const first = await request(app).get('/limited');
    expect(first.status).toBe(200);
    expect(first.headers['ratelimit-limit']).toBe('2');
    expect(first.headers['ratelimit-remaining']).toBe('1');

    const second = await request(app).get('/limited');
    expect(second.status).toBe(200);
    expect(second.headers['ratelimit-remaining']).toBe('0');

    const third = await request(app).get('/limited');
    expect(third.status).toBe(429);
    expect(third.body).toEqual({
      error: 'TooManyRequests',
      message: 'Rate limit exceeded for test endpoint.',
    });
  });

  it('isolates rate-limit buckets per authenticated userId when keyByUser is true', async () => {
    const app = express();
    app.use((req, _res, next) => {
      const userId = req.header('x-test-user');
      if (userId) {
        req.user = { userId, email: `${userId}@bank.com`, role: UserRole.TRADE_RM };
      }
      next();
    });

    const limiter = createRateLimiter({
      windowMs: 60_000,
      max: 1,
      message: 'Per-user limit reached.',
      keyByUser: true,
    });

    app.post('/ai-op', limiter, (_req, res) => {
      res.json({ ok: true });
    });

    const rm1First = await request(app).post('/ai-op').set('x-test-user', 'rm-1');
    expect(rm1First.status).toBe(200);

    const rm1Second = await request(app).post('/ai-op').set('x-test-user', 'rm-1');
    expect(rm1Second.status).toBe(429);

    // Different authenticated user from the same IP gets their own bucket
    const rm2First = await request(app).post('/ai-op').set('x-test-user', 'rm-2');
    expect(rm2First.status).toBe(200);
  });
});
