import assert from 'node:assert/strict';
import test from 'node:test';
import { withTransientDatabaseRetry } from '../src/services/database.ts';

test('retries a transient PostgreSQL connection timeout once', async () => {
  let attempts = 0;
  const result = await withTransientDatabaseRetry(async () => {
    attempts += 1;
    if (attempts === 1) {
      throw new Error('Connection terminated due to connection timeout');
    }
    return 'connected';
  });

  assert.equal(result, 'connected');
  assert.equal(attempts, 2);
});

test('does not retry non-transient database errors', async () => {
  let attempts = 0;
  await assert.rejects(
    withTransientDatabaseRetry(async () => {
      attempts += 1;
      throw new Error('permission denied');
    }),
    /permission denied/
  );

  assert.equal(attempts, 1);
});
