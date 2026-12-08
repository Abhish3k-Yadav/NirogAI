import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import {
  ChatLanguage,
  ChatRequestBody,
  ChatResponseBody,
  ChatMessage,
} from '../types.js';
import {
  SYSTEM_PROMPT,
  buildSystemPrompt,
  chatWithLLM,
  toGeminiContents,
} from '../services/llm.js';
import { checkAvailability, createAppointment } from '../services/calendar.js';
import { saveAppointment, saveChatMessage } from '../services/database.js';
import { sendAppointmentNotifications } from '../services/email.js';
import { findClinicDoctor, getDoctorRoster } from '../services/doctors.js';

export const chatRouter = Router();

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

function isNonEmptyString(value: unknown, maxLength = 200): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.trim().length <= maxLength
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
    if (
      !Array.isArray(history) ||
      history.length > 40 ||
      history.some(
        (item) =>
          !item ||
          !['user', 'assistant'].includes(item.role) ||
          typeof item.content !== 'string' ||
          item.content.length > 8000
      )
    ) {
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
      await saveChatMessage(sessionId, 'user', message.trim());
      const result = await chatWithLLM(
        buildSystemPrompt(language, doctorRoster),
        history,
        message.trim(),
        {
          timeoutMs: Number(process.env.LLM_TIMEOUT_MS || 20000),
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
                      : 'I need both a doctor name and date to check availability. Please provide both details.',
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
                        ? 'क्लिनिक की डॉक्टर सूची अभी सेट नहीं की गई है। कृपया सूची के लिए क्लिनिक से संपर्क करें।'
                        : 'The clinic doctor list has not been configured yet. Please contact the clinic for its current doctor list.'
                      : language === 'hi'
                        ? 'कृपया क्लिनिक की उपलब्ध डॉक्टर सूची में से डॉक्टर का नाम चुनें।'
                        : 'Please choose a doctor from the clinic’s configured doctor list.',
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
                      ? `${formattedDate} को ${clinicDoctor.name} के लिए कोई खाली समय नहीं है। क्या आप कोई दूसरी भविष्य की तारीख देखना चाहेंगे?`
                      : `${clinicDoctor.name} doesn't have any open slots on ${formattedDate} (India time). Would you like to try another future date?`,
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
                      ? `${formattedDate} को ${clinicDoctor.name} के लिए उपलब्ध समय: ${formattedSlots}। कृपया इनमें से एक समय चुनें। अगर कोई समय सही न हो, तो दूसरी तारीख पूछें।`
                      : `Here are available times for ${clinicDoctor.name} on ${formattedDate}: ${formattedSlots}. Please pick one (e.g., "${formatTime(
                          displaySlots[0]
                        )}"). If none work, ask for another date.`,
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
                      ? 'अपॉइंटमेंट बुक करने के लिए आपका नाम, ईमेल, डॉक्टर का नाम, तारीख और समय चाहिए। कृपया सभी जानकारी दें।'
                      : 'I need your name, email, doctor preference, date, and time to book the appointment. Please provide all the required information.',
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
                      ? 'अपॉइंटमेंट की पुष्टि के लिए कृपया एक मान्य ईमेल पता दें।'
                      : 'Please provide a valid email address for the appointment confirmation.',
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
                        ? 'क्लिनिक की डॉक्टर सूची अभी सेट नहीं की गई है। बुकिंग के लिए कृपया क्लिनिक से संपर्क करें।'
                        : 'The clinic doctor list has not been configured yet. Please contact the clinic before booking.'
                      : language === 'hi'
                        ? 'कृपया क्लिनिक की उपलब्ध डॉक्टर सूची में से डॉक्टर का नाम चुनें।'
                        : 'Please choose a doctor from the clinic’s configured doctor list.',
                });
                continue;
              }
              const normalizedDoctor = clinicDoctor.name;
              const event = await createAppointment({
                name: normalizedName,
                email: normalizedEmail,
                doctor: normalizedDoctor,
                date: date.trim(),
                time: time.trim(),
              });
              let recordSaved = true;
              try {
                await saveAppointment({
                  id: event.id,
                  name: normalizedName,
                  email: normalizedEmail,
                  doctor: normalizedDoctor,
                  start: event.start,
                  end: event.end,
                });
              } catch (databaseError) {
                recordSaved = false;
                console.error(
                  'Calendar booking succeeded but appointment persistence failed:',
                  databaseError instanceof Error
                    ? databaseError.message
                    : 'Unknown database error'
                );
              }
              let emailStatus:
                | { patientSent: boolean; clinicSent: boolean }
                | null = null;
              try {
                emailStatus = await sendAppointmentNotifications({
                  name: normalizedName,
                  email: normalizedEmail,
                  doctor: normalizedDoctor,
                  start: event.start,
                  reference: event.id,
                });
              } catch (emailError) {
                console.error(
                  'Appointment was booked, but email notifications failed:',
                  emailError instanceof Error ? emailError.message : emailError
                );
              }
              const formattedDate = formatDate(date, language);
              const formattedTime = formatTime(time);
              const bookingReference =
                language === 'hi'
                  ? `(संदर्भ: ${event.id})`
                  : `(Ref: ${event.id})`;
              const persistenceNotice = recordSaved
                ? ''
                : language === 'hi'
                  ? ' क्लिनिक डेटाबेस अपडेट नहीं हो सका। कृपया यह संदर्भ संख्या सुरक्षित रखें और क्लिनिक से संपर्क करें।'
                  : ' The clinic could not update its database record, so please keep this reference and contact the clinic.';

              replies.push({
                role: 'assistant',
                content:
                  language === 'hi'
                    ? `आपका अपॉइंटमेंट ${normalizedDoctor} के साथ ${formattedDate} को ${formattedTime} IST पर कन्फर्म है। ${
                        emailStatus?.patientSent
                          ? `पुष्टि ईमेल ${normalizedEmail} पर भेज दिया गया है।`
                          : 'आपको पुष्टि ईमेल नहीं भेजा जा सका।'
                      } ${
                        emailStatus?.clinicSent
                          ? 'क्लिनिक को भी सूचना भेज दी गई है।'
                          : 'क्लिनिक को ईमेल सूचना भेजने में समस्या हुई।'
                      } ${bookingReference}${persistenceNotice}`
                    : `Your appointment is confirmed with ${normalizedDoctor} at ${formattedTime} on ${formattedDate} IST. ${
                        emailStatus?.patientSent
                          ? `A confirmation email has been sent to ${normalizedEmail}.`
                          : `I couldn't send a confirmation email to ${normalizedEmail}.`
                      } ${
                        emailStatus?.clinicSent
                          ? 'The clinic has also been notified.'
                          : 'The clinic email notification could not be sent.'
                      } ${bookingReference}${persistenceNotice}`,
              });
            }
          } catch (toolError) {
            console.error(
              `Tool ${call.name} failed:`,
              toolError instanceof Error ? toolError.message : 'Unknown error'
            );

            // Provide specific error messages based on the error type
            let errorMessage = '';
            if (call.name === 'check_availability') {
              errorMessage =
                'I encountered an issue while checking doctor availability. ';
              if (toolError instanceof Error) {
                if (toolError.message.includes('not configured')) {
                  errorMessage =
                    'The clinic calendar is not configured yet. Please contact the clinic administrator.';
                } else if (toolError.message.includes('past date')) {
                  errorMessage =
                    'That date has already passed. Please choose a future date.';
                } else if (toolError.message.includes('Calendar')) {
                  errorMessage +=
                    'Our calendar system is temporarily unavailable. Please try again in a few minutes.';
                } else if (toolError.message.includes('authentication')) {
                  errorMessage +=
                    "There's a temporary issue with our booking system. Please contact our support team.";
                } else {
                  errorMessage +=
                    'Please verify the doctor name and date format (YYYY-MM-DD), then try again.';
                }
              } else {
                errorMessage += 'Please try again or contact our support team.';
              }
            } else if (call.name === 'create_appointment') {
              errorMessage =
                'I encountered an issue while booking your appointment. ';
              if (toolError instanceof Error) {
                if (
                  toolError.message.includes('Invalid date') ||
                  toolError.message.includes('Invalid time')
                ) {
                  errorMessage +=
                    'Please check your date (YYYY-MM-DD) and time (HH:MM) format and try again.';
                } else if (
                  toolError.message.includes(
                    'Calendar service is temporarily busy'
                  )
                ) {
                  errorMessage +=
                    'Our calendar service is busy right now. Please try again in a few minutes.';
                } else if (
                  toolError.message.includes('authentication') ||
                  toolError.message.includes('access denied')
                ) {
                  errorMessage +=
                    "There's a temporary issue with the clinic's calendar access. Please contact the clinic.";
                } else if (toolError.message.includes('Calendar not found')) {
                  errorMessage +=
                    "The clinic's calendar could not be found. Please contact the clinic administrator.";
                } else if (toolError.message.includes('not configured')) {
                  errorMessage =
                    'The clinic calendar is not configured yet. Please contact the clinic administrator.';
                } else if (toolError.message.includes('no longer available')) {
                  errorMessage =
                    'That time was just booked. Please check availability again and choose another slot.';
                } else if (
                  toolError.message.includes('must be in the future') ||
                  toolError.message.includes('30-minute slot') ||
                  toolError.message.includes('available between')
                ) {
                  errorMessage = `${toolError.message} All times are India Standard Time.`;
                } else {
                  errorMessage += 'Please verify your appointment details and try again.';
                }
              } else {
                errorMessage +=
                  'Please verify all your information (name, email, doctor, date, time) and try again.';
              }
            }

            replies.push({
              role: 'assistant',
              content:
                language === 'hi'
                  ? `माफ़ कीजिए, ${call.name === 'check_availability' ? 'डॉक्टर की उपलब्धता जाँचने' : 'अपॉइंटमेंट बुक करने'} में समस्या हुई। कृपया जानकारी जाँचकर फिर कोशिश करें या क्लिनिक से संपर्क करें।`
                  : errorMessage,
            });
          }
        }

        const normalizedReplies = replies.map((r) =>
            r.role === 'assistant'
              ? { ...r, content: normalizeAssistantText(r.content) }
              : r
          );
        await Promise.all(
          normalizedReplies.map((reply) =>
            saveChatMessage(sessionId, reply.role, reply.content)
          )
        );
        return res.json({ messages: normalizedReplies });
      }

      // Return regular chat response
      const normalizedReplies = result.messages.map((r) =>
          r.role === 'assistant'
            ? { ...r, content: normalizeAssistantText(r.content) }
            : r
        );
      await Promise.all(
        normalizedReplies.map((reply) =>
          saveChatMessage(sessionId, reply.role, reply.content)
        )
      );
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
        } else if (
          userMessage.includes('cancel') ||
          userMessage.includes('reschedule') ||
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
      await saveChatMessage(sessionId, 'assistant', fallbackMessage);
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
    const { message, history = [] } = (req.body ?? {}) as ChatRequestBody;
    if (
      !message ||
      typeof message !== 'string' ||
      message.trim().length === 0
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
    const modelName = process.env.GEMINI_MODEL || 'gemini-1.5-flash';
    const model = genAI.getGenerativeModel({
      model: modelName,
      tools: [{ functionDeclarations: [] as any }],
      generationConfig: {
        temperature: 0.5,
        maxOutputTokens: 1024,
      },
    });

    const streamResult = await model.generateContentStream({
      contents: toGeminiContents(
        SYSTEM_PROMPT,
        history as any,
        message.trim()
      ) as any,
    });

    for await (const chunk of (streamResult as any).stream) {
      const text = chunk.text?.() ?? '';
      if (text) {
        res.write(`data: ${JSON.stringify({ delta: text })}\n\n`);
      }
    }

    res.write('data: [DONE]\n\n');
    res.end();
  } catch (e) {
    console.error('Streaming error:', e);
    try {
      res.write(`data: ${JSON.stringify({ error: 'stream_error' })}\n\n`);
    } finally {
      res.end();
    }
  }
});
