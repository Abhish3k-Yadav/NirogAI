import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAppointmentTemplateParams,
  getEmailConfigurationError,
} from '../src/services/email.ts';

const appointment = {
  id: 'ref123',
  referenceId: 'AB234CDE',
  name: 'Asha Patient',
  email: 'asha@example.test',
  doctor: 'Dr. K. K. Saxena',
  start: '2026-12-09T10:00:00.000Z',
  end: '2026-12-09T10:30:00.000Z',
};

const emailEnvironment = [
  'EMAILJS_SERVICE_ID',
  'EMAILJS_PUBLIC_KEY',
  'EMAILJS_PRIVATE_KEY',
  'EMAILJS_PATIENT_TEMPLATE_ID',
  'EMAILJS_ADMIN_TEMPLATE_ID',
  'CLINIC_NOTIFICATION_EMAIL',
  'BACKEND_PUBLIC_URL',
  'ICS_SIGNING_SECRET',
];

function withEmailEnvironment(
  callback: () => void,
  values: Record<string, string>
): void {
  const previous = new Map(
    emailEnvironment.map((name) => [name, process.env[name]])
  );
  try {
    for (const name of emailEnvironment) {
      const value = values[name];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    callback();
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test('requires complete server-side EmailJS and ICS configuration', () => {
  withEmailEnvironment(() => {
    assert.match(getEmailConfigurationError() ?? '', /EMAILJS_SERVICE_ID/);
    assert.doesNotMatch(
      getEmailConfigurationError() ?? '',
      /private-key-value/
    );
  }, {});
});

test('accepts configured EmailJS and HTTPS calendar-link settings', () => {
  withEmailEnvironment(() => {
    assert.equal(getEmailConfigurationError(), null);
  }, {
    EMAILJS_SERVICE_ID: 'service_test',
    EMAILJS_PUBLIC_KEY: 'public_test',
    EMAILJS_PRIVATE_KEY: 'private-key-value',
    EMAILJS_PATIENT_TEMPLATE_ID: 'template_patient',
    EMAILJS_ADMIN_TEMPLATE_ID: 'template_admin',
    CLINIC_NOTIFICATION_EMAIL: 'clinic@example.test',
    BACKEND_PUBLIC_URL: 'https://api.example.test',
    ICS_SIGNING_SECRET: 's'.repeat(32),
  });
});

test('builds separate patient and clinic template data with consistent booking details', () => {
  const patient = buildAppointmentTemplateParams(
    appointment,
    'clinic@example.test',
    'https://calendar.google.com/calendar/render?event=one',
    'https://api.example.test/appointment.ics',
    'patient'
  );
  const clinic = buildAppointmentTemplateParams(
    appointment,
    'clinic@example.test',
    'https://calendar.google.com/calendar/render?event=one',
    'https://api.example.test/appointment.ics',
    'clinic'
  );

  assert.equal(patient.to_email, appointment.email);
  assert.equal(patient.customer_name, appointment.name);
  assert.equal(clinic.to_email, 'clinic@example.test');
  assert.equal(clinic.patient_email, appointment.email);
  assert.equal(patient.appointment_date, clinic.appointment_date);
  assert.equal(patient.appointment_time, '3:30 pm');
  assert.equal(patient.time_zone, 'IST (Asia/Kolkata)');
  assert.equal(patient.booking_reference, clinic.booking_reference);
  assert.equal(patient.booking_reference, appointment.referenceId);
  assert.equal(patient.google_calendar_url, clinic.google_calendar_url);
  assert.equal(patient.ics_download_url, clinic.ics_download_url);
});

test('marks updated appointment email details as rescheduled', () => {
  const patient = buildAppointmentTemplateParams(
    appointment,
    'clinic@example.test',
    'https://calendar.google.com/calendar/render?event=one',
    'https://api.example.test/appointment.ics',
    'patient',
    true
  );
  assert.equal(patient.appointment_status, 'Rescheduled');
  assert.equal(patient.appointment_date, 'Wednesday, 9 December 2026');
  assert.equal(patient.appointment_time, '3:30 pm');
});
