import type { RequestHandler } from 'express';

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

export function createRateLimiter(
  maxRequests: number,
  windowMs: number
): RequestHandler {
  if (!Number.isSafeInteger(maxRequests) || maxRequests < 1) {
    throw new Error('Rate limit must be a positive whole number.');
  }
  if (!Number.isSafeInteger(windowMs) || windowMs < 1) {
    throw new Error('Rate-limit window must be a positive whole number.');
  }

  const rateMap = new Map<string, RateLimitEntry>();

  return (req, res, next) => {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    let entry = rateMap.get(key);

    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      rateMap.set(key, entry);
    }

    entry.count += 1;
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader(
      'X-RateLimit-Remaining',
      String(Math.max(0, maxRequests - entry.count))
    );
    res.setHeader(
      'X-RateLimit-Reset',
      String(Math.floor(entry.resetAt / 1000))
    );

    if (entry.count > maxRequests) {
      return res.status(429).json({ error: 'Too Many Requests' });
    }

    next();
  };
}
