import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export interface AppointmentCalendarDetails {
  id: string;
  referenceId: string;
  name: string;
  email: string;
  doctor: string;
  start: string;
  end: string;
}

export interface AppointmentReferenceDetails {
  name: string;
  email: string;
  doctor: string;
  start: string;
}

export interface AppointmentCalendarLinks {
  googleCalendarUrl: string;
  icsUrl: string;
}

const appointmentReferenceAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const currentAppointmentReferencePattern = /^[A-Z]{4}[A-Z0-9]{5}[2-9]$/;

function getReferenceInitials(value: string, limit: number): string {
  const initials = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .match(/[A-Z]/gi)
    ?.join('')
    .toUpperCase()
    .slice(0, limit);
  return initials ?? '';
}

export function createAppointmentReference(
  details: AppointmentReferenceDetails
): string {
  if (
    !details.name.trim() ||
    !details.email.trim() ||
    !details.doctor.trim()
  ) {
    throw new Error(
      'Cannot create an appointment reference without the patient, email, and doctor details.'
    );
  }

  const startsAt = new Date(details.start);
  if (!Number.isFinite(startsAt.getTime())) {
    throw new Error('Cannot create a reference for an invalid appointment date.');
  }

  const patientCode = getReferenceInitials(details.name, 2).padEnd(2, 'X');
  const doctorName = details.doctor.replace(/^Dr\.?\s*/i, '');
  const doctorCode = doctorName
    .split(/[^A-Z0-9]+/i)
    .filter(Boolean)
    .map((word) => word[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)
    .padEnd(2, 'X');
  const digest = createHmac('sha256', randomBytes(32))
    .update(
      JSON.stringify([
        details.name.trim().normalize('NFKC').toLocaleLowerCase('en-US'),
        details.email.trim().normalize('NFKC').toLocaleLowerCase('en-US'),
        details.doctor.trim().normalize('NFKC').toLocaleLowerCase('en-US'),
        startsAt.toISOString(),
      ])
    )
    .digest();
  const bits = digest.readUInt32BE(0) & 0x1ffffff;
  let uniqueTag = '';
  for (let index = 4; index >= 0; index -= 1) {
    uniqueTag += appointmentReferenceAlphabet[(bits >>> (index * 5)) & 31];
  }
  uniqueTag += String(2 + digest[4] % 8);

  return `${patientCode}${doctorCode}${uniqueTag}`;
}

export function isCurrentAppointmentReference(reference: string): boolean {
  return currentAppointmentReferencePattern.test(reference);
}

export function normalizeAppointmentReference(
  reference: string
): string | null {
  const trimmed = reference.trim().toUpperCase();
  if (currentAppointmentReferencePattern.test(trimmed)) return trimmed;
  if (/^\d{10}$/.test(trimmed)) return trimmed;
  if (/^[A-Z0-9]{8}$/.test(trimmed)) return trimmed;
  if (
    /^[A-Z0-9]{2}-[A-Z0-9]{2,4}-\d{6}-\d{4}-E[0-9A-F]{4}-[0-9A-F]{8}$/.test(
      trimmed
    )
  ) {
    return trimmed;
  }
  if (
    /^[A-Z0-9]{1,3}-\d{8}-[A-Z0-9]{2}-\d{4}-[A-F0-9]{16}$/.test(trimmed)
  ) {
    return trimmed;
  }
  if (/^NRG-[A-Z0-9]{5,1024}$/.test(trimmed)) return trimmed;
  if (/^[A-Z0-9]{5,1024}$/.test(trimmed)) return `NRG-${trimmed}`;
  return null;
}

function toCalendarUtc(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new Error('Appointment contains an invalid date.');
  }
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function escapeCalendarText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function foldCalendarLine(line: string): string {
  const folded: string[] = [];
  let current = '';
  let currentBytes = 0;
  for (const character of line) {
    const characterBytes = Buffer.byteLength(character, 'utf8');
    if (currentBytes + characterBytes > 75) {
      folded.push(current);
      current = ' ';
      currentBytes = 1;
    }
    current += character;
    currentBytes += characterBytes;
  }
  folded.push(current);
  return folded.join('\r\n');
}

export function createGoogleCalendarUrl(
  appointment: AppointmentCalendarDetails
): string {
  const start = toCalendarUtc(appointment.start);
  const end = toCalendarUtc(appointment.end);
  const title = `Appointment with ${appointment.doctor}`;
  const details = [
    `Patient: ${appointment.name}`,
    `Doctor: ${appointment.doctor}`,
    'Duration: 30 minutes',
    `Reference: ${appointment.referenceId}`,
  ].join('\n');
  const url = new URL('https://calendar.google.com/calendar/render');
  url.searchParams.set('action', 'TEMPLATE');
  url.searchParams.set('text', title);
  url.searchParams.set('dates', `${start}/${end}`);
  url.searchParams.set('details', details);
  url.searchParams.set('ctz', 'Asia/Kolkata');
  return url.toString();
}

export function generateAppointmentIcs(
  appointment: AppointmentCalendarDetails,
  createdAt: Date = new Date()
): string {
  const start = toCalendarUtc(appointment.start);
  const end = toCalendarUtc(appointment.end);
  const summary = `Appointment with ${appointment.doctor}`;
  const description = [
    `Patient: ${appointment.name}`,
    `Doctor: ${appointment.doctor}`,
    'Duration: 30 minutes',
    `Reference: ${appointment.referenceId}`,
  ].join('\n');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//NirogAI//Appointment//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${escapeCalendarText(`${appointment.id}@nirogai`)}`,
    `DTSTAMP:${toCalendarUtc(createdAt.toISOString())}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    `SUMMARY:${escapeCalendarText(summary)}`,
    `DESCRIPTION:${escapeCalendarText(description)}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT10M',
    'ACTION:DISPLAY',
    'DESCRIPTION:Appointment reminder',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(foldCalendarLine).join('\r\n')}\r\n`;
}

export function createIcsToken(appointmentId: string, secret: string): string {
  if (!secret) throw new Error('ICS_SIGNING_SECRET is not configured.');
  const encodedId = Buffer.from(appointmentId).toString('base64url');
  const signature = createHmac('sha256', secret)
    .update(appointmentId)
    .digest('base64url');
  return `${encodedId}.${signature}`;
}

export function readIcsToken(
  token: string,
  secret: string
): string | null {
  if (!secret) return null;
  const separator = token.lastIndexOf('.');
  if (separator <= 0) return null;

  let appointmentId: string;
  try {
    appointmentId = Buffer.from(token.slice(0, separator), 'base64url').toString(
      'utf8'
    );
  } catch {
    return null;
  }
  if (!appointmentId) return null;

  const actual = Buffer.from(token.slice(separator + 1));
  const expected = Buffer.from(
    createHmac('sha256', secret).update(appointmentId).digest('base64url')
  );
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return null;
  }
  return appointmentId;
}

export function createAppointmentCalendarLinks(
  appointment: AppointmentCalendarDetails,
  backendPublicUrl: string,
  signingSecret: string
): AppointmentCalendarLinks {
  const baseUrl = new URL(backendPublicUrl);
  const token = createIcsToken(appointment.id, signingSecret);
  return {
    googleCalendarUrl: createGoogleCalendarUrl(appointment),
    icsUrl: new URL(
      `/appointments/calendar/${encodeURIComponent(token)}.ics`,
      baseUrl
    ).toString(),
  };
}
