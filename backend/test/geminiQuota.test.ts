import assert from 'node:assert/strict';
import test from 'node:test';
import { createGeminiRequestBudget } from '../src/services/geminiQuota.ts';

test('limits each model independently per minute', () => {
  let now = 1_000_000;
  const reserve = createGeminiRequestBudget(2, 10, () => now);

  reserve('gemini-a');
  reserve('gemini-a');
  reserve('gemini-b');
  assert.throws(() => reserve('gemini-a'), /per-minute quota budget/);

  now += 60_001;
  assert.doesNotThrow(() => reserve('gemini-a'));
});

test('enforces a rolling daily request budget', () => {
  let now = 1_000_000;
  const reserve = createGeminiRequestBudget(10, 2, () => now);

  reserve('gemini-a');
  now += 60_001;
  reserve('gemini-a');
  assert.throws(() => reserve('gemini-a'), /daily quota budget/);

  now += 24 * 60 * 60 * 1000;
  assert.doesNotThrow(() => reserve('gemini-a'));
});
