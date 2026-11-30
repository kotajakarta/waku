import type { Request, Response, NextFunction, RequestHandler } from 'express';

export interface RateLimiterOptions {
  windowMs: number;
  max: number;
  keyFn: (req: Request) => string;
}

interface WindowEntry {
  count: number;
  resetAt: number;
}

const PRUNE_THRESHOLD = 1000;

/**
 * Fixed-window, in-memory rate limiter keyed per caller (e.g. user id).
 * Suitable for the single-process desktop/server deployment of WAKU.
 */
export function createRateLimiter(opts: RateLimiterOptions): RequestHandler {
  const windows = new Map<string, WindowEntry>();

  function prune(now: number): void {
    for (const [key, entry] of windows) {
      if (entry.resetAt <= now) windows.delete(key);
    }
  }

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    if (windows.size > PRUNE_THRESHOLD) prune(now);

    const key = opts.keyFn(req);
    const entry = windows.get(key);
    if (!entry || entry.resetAt <= now) {
      windows.set(key, { count: 1, resetAt: now + opts.windowMs });
      next();
      return;
    }

    if (entry.count >= opts.max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))));
      res.status(429).json({ error: 'Too many requests' });
      return;
    }

    entry.count += 1;
    next();
  };
}
