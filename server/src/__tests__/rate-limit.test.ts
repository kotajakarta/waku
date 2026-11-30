import { describe, it, expect, vi, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createRateLimiter } from '../middleware/rateLimit.js';

function buildApp() {
  const app = express();
  app.get(
    '/limited',
    createRateLimiter({
      windowMs: 60_000,
      max: 2,
      keyFn: (req) => String(req.headers['x-user'] ?? 'anon'),
    }),
    (_req, res) => {
      res.json({ ok: true });
    }
  );
  return app;
}

describe('createRateLimiter', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('blocks after max requests within window and resets after window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T10:00:00Z'));
    const app = buildApp();

    expect((await request(app).get('/limited').set('x-user', 'u1')).status).toBe(200);
    expect((await request(app).get('/limited').set('x-user', 'u1')).status).toBe(200);
    const blocked = await request(app).get('/limited').set('x-user', 'u1');
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: 'Too many requests' });

    // Different key is tracked independently
    expect((await request(app).get('/limited').set('x-user', 'u2')).status).toBe(200);

    vi.setSystemTime(new Date('2026-11-30T10:01:01Z'));
    expect((await request(app).get('/limited').set('x-user', 'u1')).status).toBe(200);
  });
});
