import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import {
  ChatLanguage,
  ChatRequestBody,
  ChatResponseBody,
  ChatMessage,
} from '../types.js';
import {
  buildSystemPrompt,
  chatWithLLM,
  getLlmTimeoutMs,
  isRetryableGeminiError,
  resolveGeminiModels,
  toGeminiContents,
  type LlmResult,
} from '../services/llm.js';
import {
  createBookingConfirmation,
  formatDoctorRosterReply,
  getEmailTurnBookingConfirmation,
} from '../services/chatFlow.js';
import { reserveGeminiRequest } from '../services/geminiQuota.js';
import {
  appointmentLocalTimeToIso,
  checkAvailability,
  createAppointment,
  deleteAppointmentEvent,
  updateAppointmentEventTime,
} from '../services/calendar.js';
import {
  createPersistedAppointment,
  findAppointmentForReschedule,
  reschedulePersistedAppointment,
  saveChatMessage,
} from '../services/database.js';
import {
  sendAppointmentNotifications,
  sendAppointmentRescheduledNotification,
} from '../services/email.js';
import { findClinicDoctor, getDoctorRoster } from '../services/doctors.js';

export const chatRouter = Router();

const CHAT_HISTORY_RETRY_COOLDOWN_MS = 60_000;
let chatHistoryRetryAt = 0;
let chatHistorySaveInFlight: Promise<void> | null = null;

async function persistChatMessageBestEffort(
  sessionId: string,
  role: string,
  content: string
): Promise<void> {
  if (Date.now() < chatHistoryRetryAt) return;
  if (chatHistorySaveInFlight) return chatHistorySaveInFlight;

  chatHistorySaveInFlight = saveChatMessage(sessionId, role, content);
  try {
    await chatHistorySaveInFlight;
    chatHistoryRetryAt = 0;
  } catch (error) {
    chatHistoryRetryAt = Date.now() + CHAT_HISTORY_RETRY_COOLDOWN_MS;
    console.warn(
      'Chat history could not be saved:',
      error instanceof Error ? error.message : 'Unknown database error'
    );
  } finally {
    chatHistorySaveInFlight = null;
  }
}

// Normalize assistant text for consistent spacing, capitalization, and punctuation.
function normalizeAssistantText(text: string): string {
  if (!text) return text;
  let t = text.replace(/\s+$/g, '').replace(/\r\n/g, '\n');
  // Collapse 3+ newlines to 2
  t = t.replace(/\n{3,}/g, '\n\n');
  // Ensure bullet points start with a single leading bullet and space
  t = t.replace(/^[•*-]\s*/gm, '• ');
  // Capitalize first letter if sentence-like
  t = t.replace(/^([a-z])/, (m, g1) => g1.toUpperCase());
  // Ensure a terminal period if last char is alphanumeric and not punctuation (avoid for bullets/questions)
  if (/^[A-Za-z0-9)]$/.test(t.slice(-1)) && !/\n• /.test(t.slice(-30))) {
    t += '.';
  }
  return t;
}

function normalizeAssistantReply(
  text: string,
  doctorRoster: ReturnType<typeof getDoctorRoster>,
  language: ChatLanguage
): string {
  return normalizeAssistantText(
    formatDoctorRosterReply(text, doctorRoster, language) ?? text
  );
}

function formatDate(dateStr: string, language: ChatLanguage): string {
  try {
    const date = new Date(dateStr);
    return date.toLocaleDateString(language === 'hi' ? 'hi-IN' : 'en-IN', {
      timeZone: 'Asia/Kolkata',
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

function formatTime(timeStr: string): string {
  try {
    const [hours, minutes] = timeStr.split(':');
    const hour = parseInt(hours);
    const ampm = hour >= 12 ? 'PM' : 'AM';
    const displayHour = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
    return `${displayHour}:${minutes} ${ampm}`;
  } catch {
    return timeStr;
  }
}

function formatIsoTime(value: string, language: ChatLanguage): string {
  return new Date(value).toLocaleTimeString(
    language === 'hi' ? 'hi-IN' : 'en-IN',
    {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      minute: '2-digit',
    }
  );
}

function hasConfirmedReschedule(
  history: ChatMessage[],
  userMessage: string,
  date: string,
  time: string,
  language: ChatLanguage
): boolean {
  const confirmation = /^(?:yes|yes,? please|yes,? reschedule|confirm(?: it)?|go ahead|proceed|that'?s correct|that is correct|हाँ|हां|जी हाँ|जी हां|पुष्टि करें|बदल दें)[.! ]*$/i;
  if (!confirmation.test(userMessage.trim())) return false;

  const lastAssistant = [...history]
    .reverse()
    .find((message) => message.role === 'assistant')?.content;
  if (!lastAssistant) return false;

  const confirmationPrompt =
    /confirm|reschedul|would you like me to|reply yes|पुष्टि|बदल दें/i;
  return (
    confirmationPrompt.test(lastAssistant) &&
    lastAssistant.includes(formatDate(date, language)) &&
    lastAssistant.toLowerCase().includes(formatTime(time).toLowerCase())
  );
}

function isNonEmptyString(value: unknown, maxLength = 200): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.trim().length <= maxLength
  );
}

function isValidChatHistory(history: unknown): history is ChatMessage[] {
  return (
    Array.isArray(history) &&
    history.length <= 40 &&
    history.every(
      (item) =>
        item &&
        (item.role === 'user' || item.role === 'assistant') &&
        typeof item.content === 'string' &&
        item.content.length <= 8000
    )
  );
}

chatRouter.post<unknown, ChatResponseBody, ChatRequestBody>(
  '/',
  async (req, res) => {
    const body = req.body ?? {};
    const { message, history = [] } = body;
    const language: ChatLanguage = body.language === 'hi' ? 'hi' : 'en';
    const sessionId =
      typeof body.sessionId === 'string' &&
      body.sessionId.trim().length > 0 &&
      body.sessionId.trim().length <= 128
        ? body.sessionId.trim()
        : randomUUID();

    // Validate input
    if (
      !message ||
      typeof message !== 'string' ||
      message.trim().length === 0 ||
      message.trim().length > 1000
    ) {
      return res.status(400).json({
        messages: [
          {
            role: 'assistant',
            content:
              language === 'hi'
                ? 'कृपया बातचीत जारी रखने के लिए एक मान्य संदेश लिखें।'
                : 'Please provide a valid message to continue our conversation.',
          },
        ],
      });
    }

    // Validate history
    if (!isValidChatHistory(history)) {
      return res.status(400).json({
        messages: [
          {
            role: 'assistant',
            content:
              language === 'hi'
                ? 'बातचीत का पिछला संदेश सही प्रारूप में नहीं है।'
                : 'Invalid conversation history format.',
          },
        ],
      });
    }

    try {
      const doctorRoster = getDoctorRoster();
      void persistChatMessageBestEffort(sessionId, 'user', message.trim());
      const emailTurnConfirmation = getEmailTurnBookingConfirmation(
        history,
        message.trim(),
        doctorRoster,
        language
      );
      if (emailTurnConfirmation) {
        const reply: ChatMessage = {
          role: 'assistant',
          content: normalizeAssistantText(emailTurnConfirmation),
        };
        void persistChatMessageBestEffort(
          sessionId,
          reply.role,
          reply.content
        );
        return res.json({ messages: [reply] });
      }

      const result: LlmResult = await chatWithLLM(
        buildSystemPrompt(language, doctorRoster),
        history,
        message.trim(),
        {
          timeoutMs: getLlmTimeoutMs(),
          language,
        }
      );

      if (result.toolCalls && result.toolCalls.length > 0) {
        const replies: ChatMessage[] = [];

        for (const call of result.toolCalls) {
          try {
            if (call.name === 'check_availability') {
              const { doctor, date } = call.arguments as {
                doctor: string;
                date: string;
              };

              if (!isNonEmptyString(doctor) || !isNonEmptyString(date, 10)) {
                replies.push({
                  role: 'assistant',
                  content:
                    language === 'hi'
                      ? 'उपलब्धता जाँचने के लिए डॉक्टर का नाम और तारीख दोनों बताएं।'
                      : 'Please share a doctor and date.',
                });
                continue;
              }

              const clinicDoctor = findClinicDoctor(doctor, doctorRoster);
              if (!clinicDoctor) {
                replies.push({
                  role: 'assistant',
                  content:
                    doctorRoster.length === 0
                      ? language === 'hi'
                        ? 'क्लिनिक की डॉक्टर सूची अभी उपलब्ध नहीं है। कृपया क्लिनिक से संपर्क करें।'
                        : 'The clinic doctor list is not available. Please contact the clinic.'
                      : language === 'hi'
                        ? 'कृपया क्लिनिक की डॉक्टर सूची से नाम चुनें।'
                        : 'Choose a doctor from the clinic list.',
                });
                continue;
              }

              const slots = await checkAvailability({
                doctor: clinicDoctor.name,
                date: date.trim(),
              });
              const formattedDate = formatDate(date, language);

              if (slots.length === 0) {
                replies.push({
                  role: 'assistant',
                  content:
                    language === 'hi'
                      ? `${formattedDate} को ${clinicDoctor.name} के लिए समय उपलब्ध नहीं है। दूसरी तारीख देखें?`
                      : `No open times for ${clinicDoctor.name} on ${formattedDate} (IST). Try another date?`,
                });
              } else {
                // Show at most 6 spaced slots (first 3 and last 3 if many)
                let displaySlots = slots;
                if (slots.length > 6) {
                  const first = slots.slice(0, 3);
                  const last = slots.slice(-3);
                  displaySlots = [...first, ...last];
                }
                const formattedSlots = displaySlots.map(formatTime).join(', ');
                replies.push({
                  role: 'assistant',
                  content:
                    language === 'hi'
                      ? `${formattedDate} को ${clinicDoctor.name} के समय: ${formattedSlots}। कृपया एक समय चुनें।`
                      : `${clinicDoctor.name} is available on ${formattedDate} (IST): ${formattedSlots}. Please choose a time.`,
                });
              }
            } else if (call.name === 'create_appointment') {
              const { name, email, doctor, date, time } = call.arguments as {
                name: string;
                email: string;
                doctor: string;
                date: string;
                time: string;
              };

              if (
                !isNonEmptyString(name) ||
                !isNonEmptyString(email, 254) ||
                !isNonEmptyString(doctor) ||
                !isNonEmptyString(date, 10) ||
                !isNonEmptyString(time, 5)
              ) {
                replies.push({
                  role: 'assistant',
                  content:
                    language === 'hi'
                      ? 'बुकिंग की कुछ जानकारी बाकी है। कृपया छूटी हुई जानकारी दें।'
                      : 'Some booking details are missing. Please share the missing information.',
                });
                continue;
              }

              // Validate email format
              const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
              const normalizedEmail = email.trim();
              if (!emailRegex.test(normalizedEmail)) {
                replies.push({
                  role: 'assistant',
                  content:
                    language === 'hi'
                      ? 'कृपया सही ईमेल पता दें।'
                      : 'Please enter a valid email address.',
                });
                continue;
              }

              const normalizedName = name.trim();
              const clinicDoctor = findClinicDoctor(doctor, doctorRoster);
              if (!clinicDoctor) {
                replies.push({
                  role: 'assistant',
                  content:
                    doctorRoster.length === 0
                      ? language === 'hi'
                        ? 'क्लिनिक की डॉक्टर सूची उपलब्ध नहीं है। कृपया क्लिनिक से संपर्क करें।'
                        : 'The clinic doctor list is not available. Please contact the clinic.'
                      : language === 'hi'
                        ? 'कृपया क्लिनिक की डॉक्टर सूची से नाम चुनें।'
                        : 'Choose a doctor from the clinic list.',
                });
                continue;
              }
              const normalizedDoctor = clinicDoctor.name;
              const normalizedDate = date.trim();
              const normalizedTime = time.trim();
              const start = appointmentLocalTimeToIso(
                normalizedDate,
                normalizedTime
              );
              const end = new Date(
                new Date(start).getTime() + 30 * 60 * 1000
              ).toISOString();
              const event = await createPersistedAppointment(
                {
                  name: normalizedName,
                  email: normalizedEmail,
                  doctor: normalizedDoctor,
                  start,
                  end,
                },
                () =>
                  createAppointment({
                    name: normalizedName,
                    email: normalizedEmail,
                    doctor: normalizedDoctor,
                    date: normalizedDate,
                    time: normalizedTime,
                  }),
                deleteAppointmentEvent
              );
              let emailStatus:
                | { patientSent: boolean; clinicSent: boolean }
                | null = null;
              try {
                emailStatus = await sendAppointmentNotifications({
                  id: event.id,
                  referenceId: event.referenceId,
                  name: normalizedName,
                  email: normalizedEmail,
                  doctor: normalizedDoctor,
                  start: event.start,
                  end: event.end,
                });
              } catch (emailError) {
                console.error(
                  'Appointment was booked, but email notifications failed:',
                  emailError instanceof Error ? emailError.message : emailError
                );
              }
              const formattedDate = formatDate(date, language);
              const formattedTime = formatTime(time);
              const patientEmailStatus = emailStatus?.patientSent
                ? language === 'hi'
                  ? 'पुष्टि ईमेल भेजा गया।'
                  : 'Confirmation email sent.'
                : language === 'hi'
                  ? 'पुष्टि ईमेल नहीं भेजा जा सका।'
                  : 'Confirmation email could not be sent.';
              const clinicEmailStatus = emailStatus?.clinicSent
                ? language === 'hi'
                  ? 'क्लिनिक को सूचना भेजी गई।'
                  : 'Clinic notified.'
                : language === 'hi'
                  ? 'क्लिनिक को सूचना नहीं भेजी जा सकी।'
                  : 'Clinic notification could not be sent.';

              replies.push({
                role: 'assistant',
                content:
                  language === 'hi'
                    ? `${normalizedDoctor} के साथ ${formattedDate}, ${formattedTime} IST पर अपॉइंटमेंट बुक हुई। संदर्भ: ${event.referenceId}। ${patientEmailStatus} ${clinicEmailStatus}`
                    : `Booked: ${normalizedDoctor}, ${formattedDate} at ${formattedTime} IST. Ref: ${event.referenceId}. ${patientEmailStatus} ${clinicEmailStatus}`,
              });
            } else if (call.name === 'find_appointment') {
              const { referenceId, email } = call.arguments as {
                referenceId: string;
                email: string;
              };

              if (
                !isNonEmptyString(referenceId, 256) ||
                !isNonEmptyString(email, 254) ||
                !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
              ) {
                replies.push({
                  role: 'assistant',
                  content:
                    language === 'hi'
                      ? 'अपॉइंटमेंट खोजने के लिए बुकिंग संदर्भ और उसी बुकिंग का ईमेल दोनों दें।'
                      : 'To find the booking, provide both its reference ID and the email used when booking.',
                });
                continue;
              }

              const appointment = await findAppointmentForReschedule(
                referenceId.trim(),
                email.trim()
              );
              replies.push({
                role: 'assistant',
                content: appointment
                  ? language === 'hi'
                    ? `आपकी अपॉइंटमेंट: ${appointment.doctor}, ${formatDate(appointment.start, language)} को ${formatIsoTime(appointment.start, language)} IST। नई तारीख और समय क्या होगा?`
                    : `Found your appointment: ${appointment.doctor}, ${formatDate(appointment.start, language)} at ${formatIsoTime(appointment.start, language)} IST. What new date and time would you like?`
                  : language === 'hi'
                    ? 'इन विवरणों से अपॉइंटमेंट नहीं मिली। संदर्भ और ईमेल जाँचें या क्लिनिक से संपर्क करें।'
                    : 'No confirmed appointment matches those details. Check the reference and email, or contact the clinic.',
              });
            } else if (call.name === 'reschedule_appointment') {
              const { referenceId, email, date, time } = call.arguments as {
                referenceId: string;
                email: string;
                date: string;
                time: string;
              };

              if (
                !isNonEmptyString(referenceId, 256) ||
                !isNonEmptyString(email, 254) ||
                !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
                !isNonEmptyString(date, 10) ||
                !isNonEmptyString(time, 5)
              ) {
                replies.push({
                  role: 'assistant',
                  content:
                    language === 'hi'
                      ? 'बदलाव के लिए बुकिंग संदर्भ, वही ईमेल, नई तारीख और समय दें।'
                      : 'Please provide the booking reference, booking email, new date, and time.',
                });
                continue;
              }

              const normalizedEmail = email.trim();
              const normalizedDate = date.trim();
              const normalizedTime = time.trim();
              const appointment = await findAppointmentForReschedule(
                referenceId.trim(),
                normalizedEmail
              );
              if (!appointment) {
                replies.push({
                  role: 'assistant',
                  content:
                    language === 'hi'
                      ? 'इन विवरणों से अपॉइंटमेंट नहीं मिली। कोई बदलाव नहीं हुआ। क्लिनिक से संपर्क करें।'
                      : 'No confirmed appointment matches those details. Nothing changed. Please contact the clinic.',
                });
                continue;
              }

              const start = appointmentLocalTimeToIso(
                normalizedDate,
                normalizedTime
              );
              const end = new Date(
                new Date(start).getTime() + 30 * 60 * 1000
              ).toISOString();
              const slots = await checkAvailability({
                doctor: appointment.doctor,
                date: normalizedDate,
              });
              if (!slots.includes(normalizedTime)) {
                const alternatives = slots
                  .slice(0, 6)
                  .map(formatTime)
                  .join(', ');
                replies.push({
                  role: 'assistant',
                  content:
                    slots.length > 0
                      ? language === 'hi'
                        ? `${normalizedDate} को यह समय उपलब्ध नहीं है। विकल्प: ${alternatives}। एक समय चुनें।`
                        : `That time is unavailable. Choose from ${alternatives} on ${formatDate(normalizedDate, language)}.`
                      : language === 'hi'
                        ? 'इस तारीख को समय उपलब्ध नहीं है। दूसरी तारीख चुनें।'
                        : `No open times on ${formatDate(normalizedDate, language)}. Choose another date.`,
                });
                continue;
              }

              if (
                !hasConfirmedReschedule(
                  history,
                  message.trim(),
                  normalizedDate,
                  normalizedTime,
                  language
                )
              ) {
                replies.push({
                  role: 'assistant',
                  content:
                    language === 'hi'
                      ? `पुष्टि करें: ${appointment.doctor} की अपॉइंटमेंट ${formatDate(appointment.start, language)} ${formatIsoTime(appointment.start, language)} से ${formatDate(normalizedDate, language)} ${formatTime(normalizedTime)} IST पर बदलें? “हाँ, बदल दें” लिखें। अभी बदलाव नहीं हुआ।`
                      : `Confirm: move ${appointment.doctor} from ${formatDate(appointment.start, language)} at ${formatIsoTime(appointment.start, language)} to ${formatDate(normalizedDate, language)} at ${formatTime(normalizedTime)} IST. Reply "Yes, reschedule". Nothing has changed yet.`,
                });
                continue;
              }

              const updatedAppointment = await reschedulePersistedAppointment(
                {
                  referenceId: appointment.id,
                  email: normalizedEmail,
                  start,
                  end,
                },
                (current, newStart, newEnd) =>
                  updateAppointmentEventTime(
                    current.id,
                    newStart,
                    newEnd
                  ),
                (current) =>
                  updateAppointmentEventTime(
                    current.id,
                    current.start,
                    current.end
                  )
              );
              const updateEmailSent =
                await sendAppointmentRescheduledNotification(
                  updatedAppointment
                );
              replies.push({
                role: 'assistant',
                content:
                  language === 'hi'
                    ? `अपॉइंटमेंट ${formatDate(updatedAppointment.start, language)} को ${formatIsoTime(updatedAppointment.start, language)} IST पर बदल गई। संदर्भ: ${updatedAppointment.referenceId}। ${updateEmailSent ? 'ईमेल अपडेट भेजा गया।' : 'ईमेल नहीं भेजा जा सका; नया समय नोट करें।'}`
                    : `Rescheduled: ${formatDate(updatedAppointment.start, language)} at ${formatIsoTime(updatedAppointment.start, language)} IST. Ref: ${updatedAppointment.referenceId}. ${updateEmailSent ? 'Update email sent.' : 'Update email failed; save the new time.'}`,
              });
            }
          } catch (toolError) {
            console.error(
              `Tool ${call.name} failed:`,
              toolError instanceof Error ? toolError.message : 'Unknown error'
            );

            let errorMessage: string;
            if (call.name === 'check_availability') {
              if (!(toolError instanceof Error)) {
                errorMessage = 'I could not check availability. Please try again.';
              } else if (toolError.message.includes('not configured')) {
                errorMessage =
                  'The clinic calendar is not set up. Please contact the clinic.';
              } else if (toolError.message.includes('past date')) {
                errorMessage = 'That date has passed. Choose a future date.';
              } else if (toolError.message.includes('Calendar')) {
                errorMessage =
                  'The calendar is unavailable. Please try again shortly.';
              } else if (toolError.message.includes('authentication')) {
                errorMessage =
                  'I cannot access the calendar. Please contact the clinic.';
              } else {
                errorMessage =
                  'I could not check availability. Check the doctor and date, then try again.';
              }
            } else if (call.name === 'create_appointment') {
              if (!(toolError instanceof Error)) {
                errorMessage =
                  'I could not confirm the booking. Please contact the clinic.';
              } else if (
                toolError.message.includes('Invalid date') ||
                toolError.message.includes('Invalid time')
              ) {
                errorMessage = 'That date or time is invalid. Please check it.';
              } else if (
                toolError.message.includes('Calendar service is temporarily busy')
              ) {
                errorMessage = 'The calendar is busy. Please try again shortly.';
              } else if (
                toolError.message.includes('authentication') ||
                toolError.message.includes('access denied') ||
                toolError.message.includes('Calendar not found') ||
                toolError.message.includes('not configured')
              ) {
                errorMessage =
                  'The clinic calendar is unavailable. Please contact the clinic.';
              } else if (toolError.message.includes('no longer available')) {
                errorMessage =
                  'That time was just booked. Please choose another available time.';
              } else if (
                toolError.message.includes('Database persistence is required') ||
                toolError.message.includes('Appointment storage') ||
                toolError.message.includes('could not be saved')
              ) {
                errorMessage =
                  'The booking was not confirmed. Please contact the clinic before retrying.';
              } else if (
                toolError.message.includes('must be in the future') ||
                toolError.message.includes('30-minute slot') ||
                toolError.message.includes('available between')
              ) {
                errorMessage =
                  'Choose a future 30-minute slot within clinic hours (IST).';
              } else {
                errorMessage =
                  'I could not confirm the booking. Check the details or contact the clinic.';
              }
            } else {
              if (
                toolError instanceof Error &&
                toolError.message.includes('status could not be verified')
              ) {
                errorMessage =
                  'The change may have completed, but I could not verify it. Please contact the clinic before trying again.';
              } else if (
                toolError instanceof Error &&
                toolError.message.includes('Appointment storage is unavailable')
              ) {
                errorMessage =
                  'I could not access appointment records. No change was made; please try again shortly.';
              } else {
                errorMessage =
                  'I could not verify the change. No appointment was changed. Please contact the clinic.';
              }
            }

            replies.push({
              role: 'assistant',
              content:
                language === 'hi'
                  ? call.name === 'check_availability'
                    ? 'उपलब्धता नहीं देख सका। कृपया थोड़ी देर बाद कोशिश करें।'
                    : call.name === 'create_appointment'
                      ? 'बुकिंग की पुष्टि नहीं हुई। क्लिनिक से संपर्क करें।'
                      : toolError instanceof Error &&
                          toolError.message.includes('status could not be verified')
                        ? 'बदलाव पूरा हुआ हो सकता है, लेकिन इसकी पुष्टि नहीं हो सकी। दोबारा कोशिश करने से पहले क्लिनिक से संपर्क करें।'
                        : 'अपॉइंटमेंट में बदलाव नहीं हुआ। क्लिनिक से संपर्क करें।'
                  : errorMessage,
            });
          }
        }

        const normalizedReplies = replies.map((r) =>
            r.role === 'assistant'
              ? {
                  ...r,
                  content: normalizeAssistantReply(
                    r.content,
                    doctorRoster,
                    language
                  ),
                }
              : r
          );
        for (const reply of normalizedReplies) {
          void persistChatMessageBestEffort(
            sessionId,
            reply.role,
            reply.content
          );
        }
        return res.json({ messages: normalizedReplies });
      }

      // Return regular chat response
      const normalizedReplies = result.messages.map((r) =>
          r.role === 'assistant'
            ? {
                ...r,
                content: normalizeAssistantReply(
                  r.content,
                  doctorRoster,
                  language
                ),
              }
            : r
        );
      for (const reply of normalizedReplies) {
        void persistChatMessageBestEffort(
          sessionId,
          reply.role,
          reply.content
        );
      }
      return res.json({ messages: normalizedReplies });
    } catch (err) {
      console.error('Chat route error:', err);

      // Check if it's a quota/rate limit error
      const isQuotaError =
        err instanceof Error &&
        (err.message.includes('quota') ||
          err.message.includes('429') ||
          err.message.includes('Too Many Requests'));

      // Provide intelligent fallback response based on user message
      const userMessage = message.toLowerCase();
      let fallbackResponse = '';

      if (language === 'hi') {
        fallbackResponse = isQuotaError
          ? 'माफ़ कीजिए, AI सेवा अभी व्यस्त है। कृपया कुछ देर बाद फिर कोशिश करें।'
          : 'माफ़ कीजिए, अनुरोध पूरा करते समय समस्या हुई। अगर आपने अभी बुकिंग की कोशिश की है, तो दोबारा प्रयास करने से पहले क्लिनिक से पुष्टि करें।';
      } else {
        if (
          userMessage.includes('book') ||
          userMessage.includes('schedule') ||
          userMessage.includes('appointment')
        ) {
          fallbackResponse = `I couldn't complete that appointment request. If you just tried to book, please contact the clinic to confirm the booking before retrying.

${
            isQuotaError ? 'The AI service is temporarily busy.' : ''
}`;
        } else if (
          userMessage.includes('available') ||
          userMessage.includes('availability') ||
          userMessage.includes('free') ||
          userMessage.includes('open')
        ) {
          fallbackResponse = `I can help check doctor availability. Please specify:

• The doctor's name
• Your preferred date (YYYY-MM-DD format)

Use a doctor name provided by the clinic.

${
            isQuotaError ? 'The AI service is temporarily busy.' : ''
}`;
        } else if (userMessage.includes('reschedule')) {
          fallbackResponse =
            'I could not verify or reschedule that appointment. I cannot confirm whether it was changed. Please contact the clinic before retrying.';
        } else if (
          userMessage.includes('cancel') ||
          userMessage.includes('change')
        ) {
          fallbackResponse = `I can't change or cancel appointments in chat yet. Please contact your clinic directly and include your appointment reference number.

${
            isQuotaError ? 'The AI service is temporarily busy.' : ''
}`;
        } else if (
          userMessage.includes('help') ||
          userMessage.includes('what') ||
          userMessage.includes('how')
        ) {
          fallbackResponse = `I'm NirogAI, your AI health assistant! I can help you with:

✅ **Checking doctor availability**
✅ **Booking new appointments** 
✅ **Finding available time slots**

**Doctor selection:** Please use a doctor's name provided by your clinic.

Just tell me what you need. Use India Standard Time (Asia/Kolkata) for appointments.

${
            isQuotaError ? 'The AI service is temporarily busy.' : ''
}`;
        } else {
          fallbackResponse = `Namaste! Main NirogAI hoon, aapka AI health assistant. Sehat se judi jaankari aur appointment booking mein main aapki madad kar sakta hoon.

I can also help you:

• **Check doctor availability** - "Check availability for my doctor"
• **Book appointments** - "I would like to book an appointment"
• **Find time slots** - "What's available next week?"

What would you like to do today?

${
            isQuotaError ? 'The AI service is temporarily busy.' : ''
}`;
        }
      }

      const fallbackMessage = normalizeAssistantText(fallbackResponse);
      void persistChatMessageBestEffort(
        sessionId,
        'assistant',
        fallbackMessage
      );
      return res.status(500).json({
        messages: [
          {
            role: 'assistant',
            content: fallbackMessage,
          },
        ],
      });
    }
  }
);

// Streaming endpoint using Server-Sent Events (SSE)
chatRouter.post('/stream', async (req, res) => {
  try {
    const {
      message,
      history = [],
      language = 'en',
    } = (req.body ?? {}) as ChatRequestBody;
    if (
      !message ||
      typeof message !== 'string' ||
      message.trim().length === 0 ||
      message.trim().length > 1000 ||
      !isValidChatHistory(history)
    ) {
      return res.status(400).end();
    }

    // Set SSE headers
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    if (!process.env.GEMINI_API_KEY) {
      // Send mock single chunk
      res.write(
        `data: ${JSON.stringify({
          delta: "Namaste! I'm NirogAI, your AI health assistant. I'm ready to help with appointments.",
        })}\n\n`
      );
      return res.end();
    }

    const { GoogleGenerativeAI } = await import('@google/generative-ai');
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY as string);
    const models = resolveGeminiModels(
      process.env.GEMINI_MODEL || process.env.GEMINI_PRIMARY_MODEL,
      process.env.GEMINI_FALLBACK_MODEL
    );
    const doctorRoster = getDoctorRoster();
    const systemInstruction = buildSystemPrompt(language, doctorRoster);
    const contents = toGeminiContents(history, message.trim()) as any;
    let hasWrittenText = false;

    const streamModel = async (modelName: string) => {
      reserveGeminiRequest(modelName);
      const controller = new AbortController();
      const timeoutMs = getLlmTimeoutMs();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const model = genAI.getGenerativeModel({
          model: modelName,
          systemInstruction,
          tools: [{ functionDeclarations: [] as any }],
          generationConfig: { maxOutputTokens: 512 },
        });
        const result = await model.generateContentStream(
          { contents },
          { signal: controller.signal }
        );
        for await (const chunk of (result as any).stream) {
          const text = chunk.text?.() ?? '';
          if (text) {
            hasWrittenText = true;
            res.write(`data: ${JSON.stringify({ delta: text })}\n\n`);
          }
        }
      } catch (error) {
        if (controller.signal.aborted) {
          throw new Error(`LLM timeout after ${timeoutMs}ms`);
        }
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    };

    try {
      await streamModel(models.primary);
    } catch (primaryError) {
      if (
        hasWrittenText ||
        !isRetryableGeminiError(primaryError) ||
        models.fallback.toLowerCase() === models.primary.toLowerCase()
      ) {
        throw primaryError;
      }

      const errorDetail =
        primaryError instanceof Error
          ? primaryError.message
          : 'Unknown Gemini error';
      console.warn(
        `Gemini stream primary ${models.primary} failed: ${errorDetail}. Trying fallback ${models.fallback}.`
      );
      try {
        await streamModel(models.fallback);
      } catch (fallbackError) {
        console.error(
          `Gemini stream fallback ${models.fallback} failed:`,
          fallbackError instanceof Error
            ? fallbackError.message
            : 'Unknown Gemini error'
        );
        res.write(
          `data: ${JSON.stringify({ error: 'model_unavailable' })}\n\n`
        );
        return res.end();
      }
    }
    res.write('data: [DONE]\n\n');
    res.end();
  } catch (e) {
    console.error(
      'Streaming error:',
      e instanceof Error ? e.message : 'Unknown streaming error'
    );
    try {
      res.write(`data: ${JSON.stringify({ error: 'stream_error' })}\n\n`);
    } finally {
      res.end();
    }
  }
});
