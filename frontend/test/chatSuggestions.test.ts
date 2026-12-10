import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  HINDI_STARTER_SUGGESTIONS,
  getSuggestedReplies,
  getTomorrowDateInIndia,
  STARTER_SUGGESTIONS,
} from '../src/chatSuggestions.ts';
import { MessageBubble } from '../src/components/MessageBubble.tsx';
import { getSmartFallback, UI_COPY } from '../src/i18n.ts';

test('NirogAI has consistent English and Hindi branding', () => {
  assert.match(UI_COPY.en.welcome, /NirogAI/);
  assert.match(UI_COPY.hi.welcome, /NirogAI/);
  assert.match(UI_COPY.hi.welcome, /[\u0900-\u097f]/);
  assert.match(UI_COPY.en.subtitle, /health information/i);
  assert.match(UI_COPY.hi.subtitle, /[\u0900-\u097f]/);
  assert.match(UI_COPY.en.footer, /clearer next step/i);
  assert.match(UI_COPY.hi.footer, /स्वास्थ्य/);
});

test('keeps offline replies short while protecting appointment requests', () => {
  assert.match(
    getSmartFallback('What is a healthy breakfast?', 'en'),
    /try again shortly/i
  );
  assert.match(
    getSmartFallback('Please book an appointment', 'en'),
    /contact the clinic before trying again/i
  );
  assert.match(
    getSmartFallback('अपॉइंटमेंट बुक करें', 'hi'),
    /क्लिनिक से संपर्क करें/
  );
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
  assert.ok(replies.includes('Choose another date'));
});

test('starter suggestions and name prompts do not assume a specific patient', () => {
  assert.equal(
    STARTER_SUGGESTIONS.some((suggestion) =>
      /aarav|sharma|patient name/i.test(suggestion)
    ),
    false
  );
  assert.ok(STARTER_SUGGESTIONS.includes('Reschedule an appointment'));
  assert.deepEqual(getSuggestedReplies('Please share your full name.'), []);
});

test('suggests only actual available slots and avoids generic repeat actions', () => {
  assert.deepEqual(
    getSuggestedReplies(
      'Here are available times: 9:00 AM, 9:30 AM, 10:00 AM. Please pick one.'
    ),
    ['9:00 AM', '9:30 AM', '10:00 AM']
  );
  assert.deepEqual(
    getSuggestedReplies(
      'I can help check availability or book an appointment. What do you need?'
    ),
    []
  );
  assert.deepEqual(
    getSuggestedReplies('Could you please provide your full name?'),
    []
  );
});

test('renders roster names as numbered specialty cards without markdown markers', () => {
  const html = renderToStaticMarkup(
    React.createElement(MessageBubble, {
      message: {
        id: 'roster',
        sender: 'assistant',
        text: 'Available doctors:\n• **Dr. A** (Cardiologist)\n• Dr. B** (Neurologist)',
        timestamp: 0,
      },
    })
  );
  assert.match(html, /doctor-entry__number[^>]*>01</);
  assert.match(html, /doctor-entry__number[^>]*>02</);
  assert.match(html, /🫀/);
  assert.match(html, /🧠/);
  assert.doesNotMatch(html, /\*\*/);
});

test('makes configured doctors in an assistant roster selectable', () => {
  const html = renderToStaticMarkup(
    React.createElement(MessageBubble, {
      message: {
        id: 'selectable-roster',
        sender: 'assistant',
        text: 'Choose a doctor:\n1. Dr. A (Cardiologist)\n2. Dr. B (Neurologist)',
        timestamp: 0,
      },
      doctorNames: ['Dr. A'],
      onSelectDoctor: () => {},
    })
  );
  assert.match(html, /bubble--doctor-list/);
  assert.match(html, /doctor-entry-grid/);
  assert.match(html, /doctor-entry doctor-entry--selectable/);
  assert.match(html, /Select Dr\. A, Cardiologist/);
  assert.equal((html.match(/doctor-entry--selectable/g) ?? []).length, 1);
  assert.match(html, /class="doctor-entry">/);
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
