import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appointmentLocalTimeToIso,
  checkAvailability,
} from '../src/services/calendar.ts';

const fixedNow = new Date('2026-12-01T00:00:00+05:30');

test('converts India appointment times to the correct UTC instant', () => {
  assert.equal(
    appointmentLocalTimeToIso('2026-12-15', '16:00', fixedNow),
    '2026-12-15T10:30:00.000Z'
  );
  assert.equal(
    appointmentLocalTimeToIso('2026-12-15', '09:00', fixedNow),
    '2026-12-15T03:30:00.000Z'
  );
});

test('accepts leap days only when the calendar date exists', () => {
  assert.doesNotThrow(() =>
    appointmentLocalTimeToIso(
      '2028-02-29',
      '10:00',
      new Date('2028-02-01T00:00:00+05:30')
    )
  );
  assert.throws(
    () => appointmentLocalTimeToIso('2027-02-29', '10:00', fixedNow),
    /Invalid date/
  );
});

test('rejects invalid, past, and off-schedule appointment times', () => {
  assert.throws(
    () => appointmentLocalTimeToIso('2026-12-15', '24:00', fixedNow),
    /Invalid time/
  );
  assert.throws(
    () => appointmentLocalTimeToIso('2026-12-15', '10:15', fixedNow),
    /30-minute slot/
  );
  assert.throws(
    () => appointmentLocalTimeToIso('2026-12-15', '17:00', fixedNow),
    /available between/
  );
  assert.throws(
    () => appointmentLocalTimeToIso('2026-11-30', '10:00', fixedNow),
    /must be in the future/
  );
});

test('reports the missing clinic calendar before attempting Google auth', async () => {
  const previousCalendarId = process.env.GOOGLE_CALENDAR_ID_PRIMARY;
  delete process.env.GOOGLE_CALENDAR_ID_PRIMARY;
  try {
    await assert.rejects(
      checkAvailability({ doctor: 'Dr. Meera Iyer', date: '2026-12-15' }),
      /GOOGLE_CALENDAR_ID_PRIMARY/
    );
  } finally {
    if (previousCalendarId === undefined) {
      delete process.env.GOOGLE_CALENDAR_ID_PRIMARY;
    } else {
      process.env.GOOGLE_CALENDAR_ID_PRIMARY = previousCalendarId;
    }
  }
});
