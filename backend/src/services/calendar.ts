import { google } from 'googleapis';

export interface AvailabilityParams {
  doctor: string;
  date: string; // ISO date (YYYY-MM-DD)
}

export interface AppointmentParams {
  name: string;
  email: string;
  doctor: string;
  date: string; // ISO date
  time: string; // e.g., 14:30
}

const APPOINTMENT_TIME_ZONE = 'Asia/Kolkata';
const INDIA_UTC_OFFSET = '+05:30';

function isValidDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10) === date;
}

function getCalendarIdForDoctor(doctor: string): string {
  // For simplicity, use a single calendar. You can extend to map per doctor via env JSON.
  if (!doctor.trim()) throw new Error('Doctor name is required');
  const calendarId = process.env.GOOGLE_CALENDAR_ID_PRIMARY;
  if (!calendarId) {
    throw new Error(
      'Clinic calendar is not configured. Set GOOGLE_CALENDAR_ID_PRIMARY.'
    );
  }
  return calendarId;
}

function getServiceAccountCredentials() {
  const clientEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const keyBase64 = process.env.GOOGLE_SERVICE_ACCOUNT_KEY_BASE64;
  if (!clientEmail || !keyBase64) {
    throw new Error('Missing Google service account env vars');
  }

  try {
    // First try to decode the entire JSON
    const privateKeyJson = JSON.parse(
      Buffer.from(keyBase64, 'base64').toString('utf8')
    );
    return { clientEmail, privateKey: privateKeyJson.private_key };
  } catch {
    // Fallback: assume it's just the private key encoded
    const privateKey = Buffer.from(keyBase64, 'base64').toString('utf8');
    return { clientEmail, privateKey };
  }
}

async function getAuthClient() {
  const { clientEmail, privateKey } = getServiceAccountCredentials();
  const scopes = ['https://www.googleapis.com/auth/calendar'];
  const jwt = new google.auth.JWT({
    email: clientEmail,
    key: privateKey,
    scopes,
  });
  await jwt.authorize();
  return jwt;
}

function toIsoDateRange(date: string) {
  if (!isValidDate(date)) {
    throw new Error(`Invalid date: ${date}`);
  }
  const start = new Date(`${date}T00:00:00.000${INDIA_UTC_OFFSET}`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

function getAppointmentDateTime(date: string, time: string): Date {
  if (!isValidDate(date)) {
    throw new Error(`Invalid date format: ${date}. Expected YYYY-MM-DD.`);
  }
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new Error(`Invalid time format: ${time}. Expected HH:MM.`);
  }
  const [hours, minutes] = time.split(':').map(Number);
  if (hours < 9 || hours > 16 || (hours === 16 && minutes > 30)) {
    throw new Error('Appointments are available between 09:00 and 16:30 IST.');
  }
  if (minutes !== 0 && minutes !== 30) {
    throw new Error('Appointment times must be on a 30-minute slot.');
  }

  return new Date(`${date}T${time}:00${INDIA_UTC_OFFSET}`);
}

export function appointmentLocalTimeToIso(
  date: string,
  time: string,
  now: Date = new Date()
): string {
  const start = getAppointmentDateTime(date, time);
  if (start.getTime() <= now.getTime()) {
    throw new Error('Appointment date and time must be in the future.');
  }
  return start.toISOString();
}

export async function checkAvailability(
  params: AvailabilityParams
): Promise<string[]> {
  let calendarId: string;
  let range: { start: string; end: string };
  try {
    calendarId = getCalendarIdForDoctor(params.doctor);
    range = toIsoDateRange(params.date);
    if (new Date(range.end).getTime() <= Date.now()) {
      throw new Error('Cannot check availability for a past date.');
    }
    const auth = await getAuthClient();
    const calendar = google.calendar({ version: 'v3', auth });

    const eventsRes = await calendar.events.list({
      calendarId,
      timeMin: range.start,
      timeMax: range.end,
      singleEvents: true,
      orderBy: 'startTime',
    });
    const events = (eventsRes.data.items ?? []).filter(
      (event) => event.status !== 'cancelled'
    );

    // Define working hours 09:00-17:00 local; generate 30-min slots
    const slots: string[] = [];
    for (let h = 9; h < 17; h++) {
      for (const m of [0, 30]) {
        slots.push(
          `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
        );
      }
    }

    // Filter out slots that overlap with existing events
    const busyIntervals = events
      .map((e) => ({
        start:
          e.start?.dateTime ??
          (e.start?.date
            ? `${e.start.date}T00:00:00${INDIA_UTC_OFFSET}`
            : undefined),
        end:
          e.end?.dateTime ??
          (e.end?.date
            ? `${e.end.date}T00:00:00${INDIA_UTC_OFFSET}`
            : undefined),
      }))
      .filter((x) => x.start && x.end) as { start: string; end: string }[];

    function isSlotFree(slot: string) {
      const slotStart = getAppointmentDateTime(params.date, slot).getTime();
      if (slotStart <= Date.now()) return false;
      const slotEnd = slotStart + 30 * 60 * 1000;
      return !busyIntervals.some((b) => {
        const bStart = new Date(b.start).getTime();
        const bEnd = new Date(b.end).getTime();
        return Math.max(slotStart, bStart) < Math.min(slotEnd, bEnd);
      });
    }

    return slots.filter(isSlotFree);
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('GOOGLE_CALENDAR_ID_PRIMARY') ||
        error.message.includes('past date') ||
        error.message.includes('Invalid date'))
    ) {
      throw error;
    }
    console.error(
      'Availability lookup failed:',
      error instanceof Error ? error.message : 'Unknown calendar error'
    );
    throw new Error('Calendar availability could not be checked.');
  }
}

export async function createAppointment(
  params: AppointmentParams
): Promise<{ id: string; start: string; end: string }> {
  try {
    const calendarId = getCalendarIdForDoctor(params.doctor);
    const startIso = appointmentLocalTimeToIso(params.date, params.time);
    const endDt = new Date(startIso);
    endDt.setMinutes(endDt.getMinutes() + 30);
    const endIso = endDt.toISOString();
    const { start, end } = toIsoDateRange(params.date);
    const auth = await getAuthClient();
    const calendar = google.calendar({ version: 'v3', auth });

    const existingEvents = await calendar.events.list({
      calendarId,
      timeMin: start,
      timeMax: end,
      singleEvents: true,
      orderBy: 'startTime',
    });
    const overlaps = (existingEvents.data.items ?? [])
      .filter((event) => event.status !== 'cancelled')
      .some((event) => {
        const eventStart = event.start?.dateTime
          ? new Date(event.start.dateTime).getTime()
          : event.start?.date
            ? new Date(
                `${event.start.date}T00:00:00${INDIA_UTC_OFFSET}`
              ).getTime()
            : Number.NaN;
        const eventEnd = event.end?.dateTime
          ? new Date(event.end.dateTime).getTime()
          : event.end?.date
            ? new Date(
                `${event.end.date}T00:00:00${INDIA_UTC_OFFSET}`
              ).getTime()
            : Number.NaN;
        return (
          Number.isFinite(eventStart) &&
          Number.isFinite(eventEnd) &&
          Math.max(new Date(startIso).getTime(), eventStart) <
            Math.min(endDt.getTime(), eventEnd)
        );
      });
    if (overlaps) {
      throw new Error(
        'Selected appointment slot is no longer available. Please choose another time.'
      );
    }

    const doctorName = params.doctor.replace(/^dr\.?\s*/i, '').trim();
    const eventData = {
      summary: `Medical Appointment - Dr. ${doctorName}`,
      description: `Patient: ${params.name}\nDoctor: Dr. ${doctorName}\nDuration: 30 minutes`,
      start: { dateTime: startIso, timeZone: APPOINTMENT_TIME_ZONE },
      end: { dateTime: endIso, timeZone: APPOINTMENT_TIME_ZONE },
      reminders: {
        useDefault: false,
        overrides: [
          { method: 'popup', minutes: 10 },
        ],
      },
    };

    const res = await calendar.events.insert({
      calendarId,
      requestBody: eventData,
    });

    if (!res.data.id) {
      throw new Error('Calendar API did not return an event ID');
    }

    const result = { id: String(res.data.id), start: startIso, end: endIso };
    return result;
  } catch (error) {
    console.error(
      'Appointment creation failed:',
      error instanceof Error ? error.message : 'Unknown calendar error'
    );

    // Provide more specific error messages
    if (error instanceof Error) {
      if (error.message.includes('Calendar usage limits exceeded')) {
        throw new Error(
          'Calendar service is temporarily busy. Please try again in a few minutes.'
        );
      } else if (error.message.includes('invalid_grant')) {
        throw new Error(
          'Calendar authentication failed. Please contact support.'
        );
      } else if (error.message.includes('notFound')) {
        throw new Error(
          'Calendar not found. Please contact support to verify configuration.'
        );
      } else if (error.message.includes('forbidden')) {
        throw new Error('Calendar access denied. Please contact support.');
      } else if (
        error.message.includes('Invalid date') ||
        error.message.includes('Invalid time')
      ) {
        throw error; // Re-throw validation errors as-is
      } else if (
        error.message.includes('must be in the future') ||
        error.message.includes('30-minute slot') ||
        error.message.includes('available between')
      ) {
        throw error;
      } else if (error.message.includes('no longer available')) {
        throw error;
      }
    }

    throw new Error(
      `Failed to create appointment: ${
        error instanceof Error ? error.message : 'Unknown error'
      }`
    );
  }
}

export async function deleteAppointmentEvent(eventId: string): Promise<void> {
  const calendarId = process.env.GOOGLE_CALENDAR_ID_PRIMARY;
  if (!calendarId) {
    throw new Error('Clinic calendar is not configured.');
  }

  const auth = await getAuthClient();
  const calendar = google.calendar({ version: 'v3', auth });
  try {
    await calendar.events.delete({ calendarId, eventId });
  } catch (error) {
    const status =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'number'
        ? error.code
        : undefined;
    if (status !== 404) throw error;
  }
}

export async function updateAppointmentEventTime(
  eventId: string,
  start: string,
  end: string
): Promise<void> {
  const startTime = new Date(start).getTime();
  const endTime = new Date(end).getTime();
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime <= startTime) {
    throw new Error('Invalid appointment time range.');
  }

  const calendarId = process.env.GOOGLE_CALENDAR_ID_PRIMARY;
  if (!calendarId) {
    throw new Error('Clinic calendar is not configured.');
  }

  const auth = await getAuthClient();
  const calendar = google.calendar({ version: 'v3', auth });
  try {
    await calendar.events.patch({
      calendarId,
      eventId,
      requestBody: {
        start: { dateTime: start, timeZone: APPOINTMENT_TIME_ZONE },
        end: { dateTime: end, timeZone: APPOINTMENT_TIME_ZONE },
      },
    });
  } catch (error) {
    console.error(
      'Appointment calendar event could not be rescheduled:',
      error instanceof Error ? error.message : 'Unknown calendar error'
    );
    throw new Error('The calendar could not update the appointment time.');
  }
}
