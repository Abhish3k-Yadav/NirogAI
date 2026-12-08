import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import test from 'node:test';
import { createRateLimiter } from '../src/middleware/rateLimiter.ts';

test('limits chat requests by the connection IP and returns rate-limit headers', async () => {
  const app = express();
  app.use(createRateLimiter(1, 60_000));
  app.post('/chat', (_req, res) => res.sendStatus(204));

  const server = app.listen(0);
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const url = `http://127.0.0.1:${address.port}/chat`;

    const first = await fetch(url, {
      method: 'POST',
      headers: { 'X-Forwarded-For': '192.0.2.1' },
    });
    assert.equal(first.status, 204);
    assert.equal(first.headers.get('X-RateLimit-Limit'), '1');
    assert.equal(first.headers.get('X-RateLimit-Remaining'), '0');

    const second = await fetch(url, {
      method: 'POST',
      headers: { 'X-Forwarded-For': '198.51.100.2' },
    });
    assert.equal(second.status, 429);
    assert.deepEqual(await second.json(), { error: 'Too Many Requests' });
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('rejects invalid rate-limit configuration', () => {
  assert.throws(() => createRateLimiter(0, 60_000), /positive whole number/);
  assert.throws(() => createRateLimiter(10, Number.NaN), /positive whole number/);
});
