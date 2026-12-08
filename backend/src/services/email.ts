import { Resend } from 'resend';

const TIME_ZONE = 'Asia/Kolkata';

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

export async function sendAppointmentNotifications(params: {
  name: string;
  email: string;
  doctor: string;
  start: string;
  reference: string;
}): Promise<{ patientSent: boolean; clinicSent: boolean }> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  const clinicEmail = process.env.CLINIC_NOTIFICATION_EMAIL;
  if (!apiKey || !from || !clinicEmail) {
    throw new Error('Email delivery is not configured');
  }

  const dateTime = new Date(params.start);
  const formattedDateTime = dateTime.toLocaleString('en-IN', {
    timeZone: TIME_ZONE,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
  const name = escapeHtml(params.name);
  const doctor = escapeHtml(params.doctor.replace(/^dr\.?\s*/i, ''));
  const reference = escapeHtml(params.reference);
  const resend = new Resend(apiKey);

  const patientMessage = {
    from,
    to: params.email,
    subject: 'Your appointment is confirmed',
    text: [
      'NirogAI | Sehat ki baat, AI ke saath.',
      '',
      `Hello ${params.name},`,
      '',
      `Your appointment with Dr. ${params.doctor.replace(/^dr\.?\s*/i, '')} is confirmed for ${formattedDateTime}.`,
      `Reference: ${params.reference}`,
      '',
      'Please contact the clinic if you need to change your appointment.',
    ].join('\n'),
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#18323a">
        <div style="background:#087f72;padding:24px 28px;color:#fff;border-radius:16px 16px 0 0">
          <p style="margin:0 0 8px;font-size:13px;letter-spacing:1px;text-transform:uppercase">NirogAI · Appointment confirmed</p>
          <h1 style="margin:0;font-size:24px">You're all set, ${name}</h1>
        </div>
        <div style="padding:24px 28px;border:1px solid #dce8e7;border-top:0;border-radius:0 0 16px 16px">
          <p>Your appointment details:</p>
          <p><strong>Doctor:</strong> Dr. ${doctor}<br>
          <strong>Date and time:</strong> ${escapeHtml(formattedDateTime)}<br>
          <strong>Reference:</strong> ${reference}</p>
          <p style="color:#52666b;font-size:14px">Please contact the clinic if you need to change your appointment.</p>
          <p style="color:#687d81;font-size:12px">Sehat ki baat, AI ke saath.</p>
        </div>
      </div>
    `,
  };
  const clinicMessage = {
    from,
    to: clinicEmail,
    subject: 'NirogAI: New clinic appointment booking',
    text: [
      'NirogAI | Sehat ki baat, AI ke saath.',
      'A new appointment has been booked.',
      `Patient: ${params.name}`,
      `Patient email: ${params.email}`,
      `Doctor: Dr. ${params.doctor.replace(/^dr\.?\s*/i, '')}`,
      `Date and time: ${formattedDateTime}`,
      `Reference: ${params.reference}`,
    ].join('\n'),
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#18323a">
        <h1>NirogAI · New appointment booking</h1>
        <p><strong>Patient:</strong> ${name}<br>
        <strong>Patient email:</strong> ${escapeHtml(params.email)}<br>
        <strong>Doctor:</strong> Dr. ${doctor}<br>
        <strong>Date and time:</strong> ${escapeHtml(formattedDateTime)}<br>
        <strong>Reference:</strong> ${reference}</p>
        <p style="color:#687d81;font-size:12px">Sehat ki baat, AI ke saath.</p>
      </div>
    `,
  };

  const deliver = async (
    recipient: 'patient' | 'clinic',
    message: typeof patientMessage
  ): Promise<boolean> => {
    try {
      const { error } = await resend.emails.send(message);
      if (error) {
        console.error(`${recipient} appointment email failed:`, error.message);
        return false;
      }
      return true;
    } catch (error) {
      console.error(
        `${recipient} appointment email failed:`,
        error instanceof Error ? error.message : 'Unknown email delivery error'
      );
      return false;
    }
  };

  const patientDelivery = deliver('patient', patientMessage);
  const clinicDelivery = deliver('clinic', clinicMessage);
  const [patientSent, clinicSent] = await Promise.all([
    patientDelivery,
    clinicDelivery,
  ]);
  return { patientSent, clinicSent };
}
