import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createAppointmentCalendarLinks,
  createAppointmentReference,
  createGoogleCalendarUrl,
  createIcsToken,
  generateAppointmentIcs,
  isCurrentAppointmentReference,
  normalizeAppointmentReference,
  readIcsToken,
} from '../src/services/appointmentCalendar.ts';

const appointment = {
  id: 'abc123',
  referenceId: 'ANKK3K7DM2',
  name: 'Anya, Test; Patient',
  email: 'anya@example.test',
  doctor: 'Dr. K. K. Saxena',
  start: '2026-12-09T10:00:00.000Z',
  end: '2026-12-09T10:30:00.000Z',
};

test('Google Calendar link uses the appointment UTC interval and event details', () => {
  const url = new URL(createGoogleCalendarUrl(appointment));
  assert.equal(url.searchParams.get('action'), 'TEMPLATE');
  assert.equal(
    url.searchParams.get('dates'),
    '20261209T100000Z/20261209T103000Z'
  );
  assert.equal(url.searchParams.get('ctz'), 'Asia/Kolkata');
  assert.match(url.searchParams.get('text') ?? '', /Dr\. K\. K\. Saxena/);
  assert.match(
    url.searchParams.get('details') ?? '',
    /ANKK3K7DM2/
  );
});

test('generates a readable reference from patient, doctor, date, time, and email', () => {
  const details = {
    name: 'Anya Test Patient',
    email: 'anya@example.test',
    doctor: 'Dr. K. K. Saxena',
    start: appointment.start,
  };
  const reference = createAppointmentReference(details);
  assert.match(reference, /^[A-Z]{4}[A-Z0-9]{5}[2-9]$/);
  assert.equal(isCurrentAppointmentReference(reference), true);
  assert.equal(reference.slice(0, 4), 'ANKK');
  assert.equal(normalizeAppointmentReference(reference), reference);
  assert.notEqual(reference, createAppointmentReference(details));
  assert.throws(
    () => createAppointmentReference({ ...details, start: 'invalid' }),
    /invalid appointment date/
  );
  assert.throws(
    () => createAppointmentReference({ ...details, email: ' ' }),
    /without the patient, email, and doctor/
  );
  assert.equal(
    normalizeAppointmentReference('NRG-RSIV2O5Q3HQHHULDFA3QS5F3KC'),
    'NRG-RSIV2O5Q3HQHHULDFA3QS5F3KC'
  );
  assert.equal(
    normalizeAppointmentReference('rsiv2o5q3hqhhuldfa3qs5f3kc'),
    'NRG-RSIV2O5Q3HQHHULDFA3QS5F3KC'
  );
  assert.equal(
    normalizeAppointmentReference('ASH-20261213-AB-1000-DF28A47D9A185F4E'),
    'ASH-20261213-AB-1000-DF28A47D9A185F4E'
  );
  assert.equal(
    normalizeAppointmentReference('RA-SS-261211-1030-EF6A5-275C3EE4'),
    'RA-SS-261211-1030-EF6A5-275C3EE4'
  );
  assert.equal(
    normalizeAppointmentReference('nrg-ZYXWV98765'),
    'NRG-ZYXWV98765'
  );
  assert.equal(normalizeAppointmentReference('2634791446'), '2634791446');
  assert.equal(normalizeAppointmentReference('abss3k7dm2'), 'ABSS3K7DM2');
  assert.equal(normalizeAppointmentReference('name@example.com'), null);
});

test('ICS file matches the event interval and includes a ten-minute reminder', () => {
  const ics = generateAppointmentIcs(
    appointment,
    new Date('2026-12-01T00:00:00.000Z')
  );
  assert.match(ics, /DTSTART:20261209T100000Z/);
  assert.match(ics, /DTEND:20261209T103000Z/);
  assert.match(ics, /TRIGGER:-PT10M/);
  assert.match(ics, /SUMMARY:Appointment with Dr\. K\. K\. Saxena/);
  assert.match(ics, /Anya\\, Test\\; Patient/);
  assert.ok(ics.endsWith('\r\n'));
});

test('ICS text escapes line breaks and folds long UTF-8 lines safely', () => {
  const ics = generateAppointmentIcs({
    ...appointment,
    name: `Patient\rATTENDEE:mailto:attacker@example.test ${'स्वास्थ्य'.repeat(12)}`,
  });
  assert.doesNotMatch(ics, /\rATTENDEE:/);
  assert.equal((ics.match(/BEGIN:VEVENT/g) ?? []).length, 1);
  assert.ok(
    ics
      .split('\r\n')
      .filter(Boolean)
      .every((line) => Buffer.byteLength(line, 'utf8') <= 75)
  );
});

test('ICS download link is signed and cannot be changed to another appointment', () => {
  const secret = 'a'.repeat(32);
  const token = createIcsToken(appointment.id, secret);
  assert.equal(readIcsToken(token, secret), appointment.id);
  assert.equal(readIcsToken(token, 'b'.repeat(32)), null);
  assert.equal(readIcsToken(`${token}x`, secret), null);

  const links = createAppointmentCalendarLinks(
    appointment,
    'https://api.nirogai.example',
    secret
  );
  assert.equal(
    new URL(links.icsUrl).pathname.startsWith('/appointments/calendar/'),
    true
  );
  assert.equal(new URL(links.googleCalendarUrl).hostname, 'calendar.google.com');
});
