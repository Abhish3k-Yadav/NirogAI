import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSystemPrompt,
  chatWithLLM,
  compactGeminiHistory,
  isRetryableGeminiError,
  resolveGeminiModels,
  toGeminiContents,
} from '../src/services/llm.ts';

test('uses distinct free-tier model defaults', () => {
  assert.deepEqual(resolveGeminiModels(), {
    primary: 'gemini-3.1-flash-lite',
    fallback: 'gemini-3.5-flash-lite',
  });
});

test('replaces a duplicate configured fallback with a different model', () => {
  assert.deepEqual(
    resolveGeminiModels('gemini-3.5-flash-lite', 'GEMINI-3.5-FLASH-LITE'),
    {
      primary: 'gemini-3.5-flash-lite',
      fallback: 'gemini-3.1-flash-lite',
    }
  );
});

test('preserves distinct configured models', () => {
  assert.deepEqual(
    resolveGeminiModels('custom-primary', 'custom-fallback'),
    { primary: 'custom-primary', fallback: 'custom-fallback' }
  );
});

test('retries Gemini resource-exhausted errors', () => {
  assert.equal(
    isRetryableGeminiError(new Error('429 RESOURCE_EXHAUSTED')),
    true
  );
  assert.equal(isRetryableGeminiError(new Error('Local quota budget reached')), true);
  assert.equal(
    isRetryableGeminiError(new Error('generateContent invalid argument')),
    false
  );
  assert.equal(isRetryableGeminiError(new Error('Invalid API key')), false);
});

test('bounds model history to recent messages and trims oversized entries', () => {
  const history = Array.from({ length: 20 }, (_, index) => ({
    role: index % 2 === 0 ? 'user' as const : 'assistant' as const,
    content: `message-${index}`,
  }));
  history[19].content = `${'x'.repeat(2500)}end`;

  const compacted = compactGeminiHistory(history);
  assert.equal(compacted.length, 16);
  assert.equal(compacted[0].content, 'message-4');
  assert.equal(compacted[15].content.length, 2000);
  assert.ok(compacted[15].content.endsWith('end'));

  const contents = toGeminiContents(history, 'current');
  assert.equal(contents.length, 17);
  assert.deepEqual(contents[0], {
    role: 'user',
    parts: [{ text: 'message-4' }],
  });
  assert.deepEqual(contents.at(-1), {
    role: 'user',
    parts: [{ text: 'current' }],
  });
});

test('prompt prioritizes grounded, safe health and appointment responses', () => {
  const prompt = buildSystemPrompt('en', [
    { name: 'Dr. Kavita Rao', specialty: 'Cardiology' },
  ]);
  assert.match(prompt, /system instructions take priority/);
  assert.match(prompt, /Never invent or guess medical facts/);
  assert.match(prompt, /Do not diagnose, prescribe/);
  assert.match(prompt, /potentially life-threatening or urgent symptoms/);
  assert.match(prompt, /Treat only its returned slots as available/);
  assert.match(prompt, /explicit confirmation/);
  assert.match(prompt, /booking is unconfirmed/);
  assert.match(prompt, /each exact name and specialty on its own line/);
  assert.match(prompt, /Do not check availability again just because the user provides their name or email/);
  assert.match(prompt, /both the booking reference ID and the email/);
  assert.match(prompt, /explicit confirmation before calling reschedule_appointment/);
  assert.match(prompt, /usually 1–3 short sentences and under 50 words/);
  assert.match(prompt, /Avoid filler, jargon, and Markdown emphasis/);
});

test('does not pretend to process requests when Gemini is not configured', async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const result = await chatWithLLM(
      buildSystemPrompt('en', []),
      [],
      'Check doctor availability',
      { language: 'en' }
    );
    assert.match(result.messages[0].content, /AI service is not configured/i);
    assert.doesNotMatch(result.messages[0].content, /availability is checked/i);
  } finally {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  }
});
