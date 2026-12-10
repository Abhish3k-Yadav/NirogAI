import {
  createAppointmentCalendarLinks,
  type AppointmentCalendarDetails,
} from './appointmentCalendar.js';
import {
  claimAppointmentNotification,
  finishAppointmentNotification,
  withEmailJsRateLimit,
} from './database.js';

const EMAILJS_SEND_URL = 'https://api.emailjs.com/api/v1.0/email/send';

interface EmailJsConfiguration {
  serviceId: string;
  publicKey: string;
  privateKey: string;
  patientTemplateId: string;
  adminTemplateId: string;
  clinicEmail: string;
  backendPublicUrl: string;
  icsSigningSecret: string;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character];
  });
}

function getEmailJsConfiguration(): EmailJsConfiguration {
  const required = {
    EMAILJS_SERVICE_ID: process.env.EMAILJS_SERVICE_ID,
    EMAILJS_PUBLIC_KEY: process.env.EMAILJS_PUBLIC_KEY,
    EMAILJS_PRIVATE_KEY: process.env.EMAILJS_PRIVATE_KEY,
    EMAILJS_PATIENT_TEMPLATE_ID: process.env.EMAILJS_PATIENT_TEMPLATE_ID,
    EMAILJS_ADMIN_TEMPLATE_ID: process.env.EMAILJS_ADMIN_TEMPLATE_ID,
    CLINIC_NOTIFICATION_EMAIL: process.env.CLINIC_NOTIFICATION_EMAIL,
    BACKEND_PUBLIC_URL: process.env.BACKEND_PUBLIC_URL,
    ICS_SIGNING_SECRET: process.env.ICS_SIGNING_SECRET,
  };
  const missing = Object.entries(required)
    .filter(([, value]) => !value?.trim())
    .map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`EmailJS/calendar delivery is not configured: ${missing.join(', ')}`);
  }

  const backendUrl = new URL(required.BACKEND_PUBLIC_URL!);
  const isLocalHttp =
    backendUrl.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(backendUrl.hostname);
  if (
    backendUrl.protocol !== 'https:' &&
    !isLocalHttp
  ) {
    throw new Error('BACKEND_PUBLIC_URL must use HTTPS outside localhost.');
  }
  if (backendUrl.username || backendUrl.password) {
    throw new Error('BACKEND_PUBLIC_URL must not contain embedded credentials.');
  }
  if (required.ICS_SIGNING_SECRET!.length < 32) {
    throw new Error('ICS_SIGNING_SECRET must contain at least 32 characters.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(required.CLINIC_NOTIFICATION_EMAIL!)) {
    throw new Error('CLINIC_NOTIFICATION_EMAIL must be a valid email address.');
  }

  return {
    serviceId: required.EMAILJS_SERVICE_ID!,
    publicKey: required.EMAILJS_PUBLIC_KEY!,
    privateKey: required.EMAILJS_PRIVATE_KEY!,
    patientTemplateId: required.EMAILJS_PATIENT_TEMPLATE_ID!,
    adminTemplateId: required.EMAILJS_ADMIN_TEMPLATE_ID!,
    clinicEmail: required.CLINIC_NOTIFICATION_EMAIL!,
    backendPublicUrl: required.BACKEND_PUBLIC_URL!,
    icsSigningSecret: required.ICS_SIGNING_SECRET!,
  };
}

export function getEmailConfigurationError(): string | null {
  try {
    getEmailJsConfiguration();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : 'EmailJS is not configured.';
  }
}

function formatAppointmentDate(start: string): string {
  return new Date(start).toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

function formatAppointmentTime(start: string): string {
  return new Date(start).toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function buildAppointmentTemplateParams(
  appointment: AppointmentCalendarDetails,
  clinicEmail: string,
  calendarUrl: string,
  icsUrl: string,
  recipient: 'patient' | 'clinic',
  rescheduled = false
): Record<string, string> {
  const appointmentDate = formatAppointmentDate(appointment.start);
  const appointmentTime = formatAppointmentTime(appointment.start);
  const doctorName = escapeHtml(
    appointment.doctor.replace(/^dr\.?\s*/i, '').trim()
  );
  const common = {
    business_name: 'NirogAI',
    doctor_name: `Dr. ${doctorName}`,
    appointment_date: appointmentDate,
    appointment_time: appointmentTime,
    time_zone: 'IST (Asia/Kolkata)',
    duration: '30 minutes',
    booking_reference: escapeHtml(appointment.referenceId),
    google_calendar_url: calendarUrl,
    ics_download_url: icsUrl,
    reminder_information:
      'The calendar file includes a reminder 10 minutes before the appointment. Google Calendar reminders follow the recipient’s calendar settings.',
    clinic_contact_email: escapeHtml(clinicEmail),
    ...(rescheduled ? { appointment_status: 'Rescheduled' } : {}),
  };

  if (recipient === 'patient') {
    return {
      ...common,
      to_email: appointment.email,
      customer_name: escapeHtml(appointment.name),
    };
  }

  return {
    ...common,
    to_email: clinicEmail,
    patient_name: escapeHtml(appointment.name),
    patient_email: escapeHtml(appointment.email),
  };
}

async function sendEmailJsTemplate(
  configuration: EmailJsConfiguration,
  templateId: string,
  templateParams: Record<string, string>
): Promise<{ sent: boolean; error?: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(EMAILJS_SEND_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        service_id: configuration.serviceId,
        template_id: templateId,
        user_id: configuration.publicKey,
        accessToken: configuration.privateKey,
        template_params: templateParams,
      }),
    });
    if (!response.ok) {
      let responseBody = await response.text();
      for (const sensitiveValue of [
        configuration.publicKey,
        configuration.privateKey,
        ...Object.values(templateParams),
      ]) {
        if (sensitiveValue.length > 2) {
          responseBody = responseBody.split(sensitiveValue).join('[redacted]');
        }
      }
      const safeResponseBody = responseBody
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted email]')
        .trim()
        .slice(0, 300);
      return {
        sent: false,
        error: `EmailJS returned HTTP ${response.status}${safeResponseBody ? `: ${safeResponseBody}` : '.'}`,
      };
    }
    return { sent: true };
  } catch (error) {
    return {
      sent: false,
      error:
        error instanceof Error
          ? error.name === 'AbortError'
            ? 'EmailJS request timed out.'
            : error.message
          : 'Unknown EmailJS request failure.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function deliverOnce(
  appointment: AppointmentCalendarDetails,
  recipient: 'patient' | 'clinic',
  configuration: EmailJsConfiguration,
  templateId: string,
  calendarUrl: string,
  icsUrl: string
): Promise<boolean> {
  const claim = await claimAppointmentNotification(appointment.id, recipient);
  if (claim === 'sent') return true;
  if (claim === 'skipped') {
    console.warn(
      `${recipient} appointment email was not resent because a prior delivery attempt is recorded.`
    );
    return false;
  }

  let result: { sent: boolean; error?: string };
  try {
    result = await withEmailJsRateLimit(() =>
      sendEmailJsTemplate(
        configuration,
        templateId,
        buildAppointmentTemplateParams(
          appointment,
          configuration.clinicEmail,
          calendarUrl,
          icsUrl,
          recipient
        )
      )
    );
  } catch (error) {
    result = {
      sent: false,
      error:
        error instanceof Error ? error.message : 'EmailJS delivery could not start.',
    };
  }
  try {
    await finishAppointmentNotification(
      appointment.id,
      recipient,
      result.error
    );
  } catch (error) {
    console.error(
      `${recipient} appointment email status could not be persisted:`,
      error instanceof Error ? error.message : 'Unknown database error'
    );
  }
  if (!result.sent) {
    console.error(`${recipient} appointment email failed: ${result.error}`);
  }
  return result.sent;
}

export async function sendAppointmentNotifications(
  appointment: AppointmentCalendarDetails
): Promise<{ patientSent: boolean; clinicSent: boolean }> {
  const configuration = getEmailJsConfiguration();
  const { googleCalendarUrl, icsUrl } = createAppointmentCalendarLinks(
    appointment,
    configuration.backendPublicUrl,
    configuration.icsSigningSecret
  );

  const deliverRecipient = async (
    recipient: 'patient' | 'clinic',
    templateId: string
  ): Promise<boolean> => {
    try {
      return await deliverOnce(
        appointment,
        recipient,
        configuration,
        templateId,
        googleCalendarUrl,
        icsUrl
      );
    } catch (error) {
      console.error(
        `${recipient} appointment email could not be attempted:`,
        error instanceof Error ? error.message : 'Unknown notification error'
      );
      return false;
    }
  };

  const patientSent = await deliverRecipient(
    'patient',
    configuration.patientTemplateId
  );
  const clinicSent = await deliverRecipient(
    'clinic',
    configuration.adminTemplateId
  );
  return { patientSent, clinicSent };
}

export async function sendAppointmentRescheduledNotification(
  appointment: AppointmentCalendarDetails
): Promise<boolean> {
  try {
    const configuration = getEmailJsConfiguration();
    const { googleCalendarUrl, icsUrl } = createAppointmentCalendarLinks(
      appointment,
      configuration.backendPublicUrl,
      configuration.icsSigningSecret
    );
    const result = await withEmailJsRateLimit(() =>
      sendEmailJsTemplate(
        configuration,
        configuration.patientTemplateId,
        buildAppointmentTemplateParams(
          appointment,
          configuration.clinicEmail,
          googleCalendarUrl,
          icsUrl,
          'patient',
          true
        )
      )
    );
    if (!result.sent) {
      console.error(
        'Appointment was rescheduled, but the updated patient email failed:',
        result.error
      );
    }
    return result.sent;
  } catch (error) {
    console.error(
      'Appointment was rescheduled, but the updated patient email could not be sent:',
      error instanceof Error ? error.message : 'Unknown notification error'
    );
    return false;
  }
}
