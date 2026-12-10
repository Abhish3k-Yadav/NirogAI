import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createBookingConfirmation,
  formatDoctorRosterReply,
  getEmailTurnBookingConfirmation,
} from '../src/services/chatFlow.ts';
import type { ChatMessage } from '../src/types.ts';

const roster = [
  { name: 'Dr. Naresh Trehan', specialty: 'Cardiothoracic Surgeon' },
  { name: 'Dr. K. K. Saxena', specialty: 'Cardiologist' },
  { name: 'Dr. Ashok Kumar Vaid', specialty: 'Medical Oncologist' },
];

const history: ChatMessage[] = [
  { role: 'assistant', content: 'Welcome.' },
  { role: 'user', content: 'Book an appointment.' },
  {
    role: 'assistant',
    content: 'Here are the available doctors at our clinic: Dr. Ashok Kumar Vaid.',
  },
  {
    role: 'user',
    content: "I'd like an appointment with Dr. Ashok Kumar Vaid.",
  },
  { role: 'assistant', content: 'What date would you like?' },
  { role: 'user', content: '2026-12-13' },
  {
    role: 'assistant',
    content:
      'Dr. Ashok Kumar Vaid is available on Sunday, 13 December 2026 (IST): 9:00 AM, 9:30 AM, 10:00 AM. Please choose a time.',
  },
  { role: 'user', content: '10:00 AM' },
  { role: 'assistant', content: 'What is your full name?' },
  { role: 'user', content: 'Abhishek' },
  { role: 'assistant', content: 'What is your email address?' },
];

test('asks for confirmation after email instead of repeating available slots', () => {
  const confirmation = getEmailTurnBookingConfirmation(
    history,
    'patient@example.test',
    roster,
    'en'
  );

  assert.match(confirmation ?? '', /Confirm: book Dr\. Ashok Kumar Vaid/);
  assert.match(confirmation ?? '', /2026-12-13 at 10:00 AM IST/);
  assert.match(confirmation ?? '', /Abhishek \(patient@example\.test\)/);
  assert.doesNotMatch(confirmation ?? '', /available on|choose a time/i);
});

test('does not infer an email-turn confirmation when the chosen slot was not available', () => {
  const changedHistory = history.map((message, index) =>
    index === 7 ? { ...message, content: '11:00 AM' } : message
  );
  assert.equal(
    getEmailTurnBookingConfirmation(
      changedHistory,
      'patient@example.test',
      roster,
      'en'
    ),
    null
  );
});

test('does not treat a reschedule email prompt as a new-booking email turn', () => {
  const rescheduleHistory = [
    ...history,
    {
      role: 'user' as const,
      content: 'I need to reschedule my appointment.',
    },
    {
      role: 'assistant' as const,
      content: 'Please provide your booking reference and booking email.',
    },
  ];
  assert.equal(
    getEmailTurnBookingConfirmation(
      rescheduleHistory,
      'patient@example.test',
      roster,
      'en'
    ),
    null
  );
});

test('confirmation prompt restates the exact booking details and states that nothing is booked yet', () => {
  const details = {
    name: 'Abhishek',
    email: 'patient@example.test',
    doctor: 'Dr. Ashok Kumar Vaid',
    date: '2026-12-13',
    time: '10:00',
  };
  const prompt = createBookingConfirmation(details, 'en');
  assert.match(prompt, /Dr\. Ashok Kumar Vaid for 2026-12-13 at 10:00 AM IST/);
  assert.match(prompt, /Abhishek \(patient@example\.test\)/);
  assert.match(prompt, /No booking has been made yet/);
});

test('formats a compressed model doctor list as a spaced canonical roster', () => {
  const reply = formatDoctorRosterReply(
    'Here are available doctors: 01🫀**Dr. Naresh Trehan**02🫀**Dr. K. K. Saxena**03🎗️**Dr. Ashok Kumar Vaid**',
    roster,
    'en'
  );

  assert.match(reply ?? '', /1\. Dr\. Naresh Trehan \(Cardiothoracic Surgeon\)\n/);
  assert.match(reply ?? '', /2\. Dr\. K\. K\. Saxena \(Cardiologist\)\n/);
  assert.match(reply ?? '', /3\. Dr\. Ashok Kumar Vaid \(Medical Oncologist\)/);
  assert.doesNotMatch(reply ?? '', /\*\*/);
});
