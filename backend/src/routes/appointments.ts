import { Router } from 'express';
import {
  generateAppointmentIcs,
  readIcsToken,
} from '../services/appointmentCalendar.js';
import { getAppointmentById } from '../services/database.js';

export const appointmentsRouter = Router();

appointmentsRouter.get('/calendar/:token.ics', async (req, res) => {
  const appointmentId = readIcsToken(
    req.params.token,
    process.env.ICS_SIGNING_SECRET ?? ''
  );
  if (!appointmentId) {
    return res.status(404).send('Calendar event not found.');
  }

  try {
    const appointment = await getAppointmentById(appointmentId);
    if (!appointment) {
      return res.status(404).send('Calendar event not found.');
    }

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="appointment.ics"');
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(generateAppointmentIcs(appointment));
  } catch (error) {
    console.error(
      'Failed to generate appointment calendar file:',
      error instanceof Error ? error.message : 'Unknown calendar file error'
    );
    return res.status(500).send('Could not generate the calendar event.');
  }
});
