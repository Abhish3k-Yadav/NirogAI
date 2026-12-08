import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HINDI_STARTER_SUGGESTIONS,
  getSuggestedReplies,
  getTomorrowDateInIndia,
  STARTER_SUGGESTIONS,
} from '../src/chatSuggestions.ts';
import { UI_COPY } from '../src/i18n.ts';

test('NirogAI has consistent English and Hindi branding', () => {
  assert.match(UI_COPY.en.welcome, /NirogAI/);
  assert.equal(
    UI_COPY.hi.welcome,
    'Namaste! Main NirogAI hoon, aapka AI health assistant. Sehat se judi jaankari aur appointment booking mein main aapki madad kar sakta hoon.'
  );
  assert.equal(UI_COPY.en.subtitle, 'Sehat ki baat, AI ke saath.');
  assert.equal(UI_COPY.hi.subtitle, UI_COPY.en.subtitle);
  assert.match(UI_COPY.en.footer, /NirogAI/);
});

test('computes tomorrow using India local date across UTC midnight boundaries', () => {
  assert.equal(
    getTomorrowDateInIndia(new Date('2026-12-08T19:00:00.000Z')),
    '2026-12-10'
  );
  assert.equal(
    getTomorrowDateInIndia(new Date('2026-12-08T17:59:00.000Z')),
    '2026-12-09'
  );
});

test('suggests a valid date when the assistant asks for one', () => {
  const replies = getSuggestedReplies(
    'Which date would you prefer?',
    new Date('2026-12-08T19:00:00.000Z')
  );
  assert.equal(replies[0], '2026-12-10');
  assert.ok(replies.includes('I have a different date'));
});

test('starter suggestions and name prompts do not assume a specific patient', () => {
  assert.equal(
    STARTER_SUGGESTIONS.some((suggestion) =>
      /aarav|sharma|patient name/i.test(suggestion)
    ),
    false
  );
  assert.deepEqual(getSuggestedReplies('Please share your full name.'), []);
});

test('Hindi mode provides Hindi starter and contextual suggestions', () => {
  assert.ok(HINDI_STARTER_SUGGESTIONS.every((suggestion) => /[\u0900-\u097f]/.test(suggestion)));
  assert.ok(
    getSuggestedReplies(
      'कृपया तारीख बताएं।',
      new Date('2026-12-08T17:59:00.000Z'),
      'hi'
    ).includes('दूसरी तारीख चुनें')
  );
});
