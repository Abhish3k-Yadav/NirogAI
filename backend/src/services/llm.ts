import { ChatLanguage, ChatMessage } from '../types.js';
import { ClinicDoctor } from './doctors.js';

export interface LlmToolCall {
  name: 'check_availability' | 'create_appointment';
  arguments: Record<string, unknown>;
}

export interface LlmResult {
  messages: ChatMessage[];
  toolCalls?: LlmToolCall[];
}

export function buildSystemPrompt(
  language: ChatLanguage,
  doctors: ClinicDoctor[]
): string {
  const roster =
    doctors.length > 0
      ? doctors
          .map((doctor) => `- ${doctor.name}: ${doctor.specialty}`)
          .join('\n')
      : 'No clinic doctors are configured. Do not invent or suggest a doctor; ask the user to contact the clinic.';
  const languageInstruction =
    language === 'hi'
      ? 'Reply in Hindi using Devanagari script. Keep names, email addresses, dates, and times unchanged.'
      : 'Reply in English.';

  return `You are NirogAI (निरोग AI), a friendly, professional AI-powered healthcare assistant for a clinic in India.

Appointment rules:
- When introducing yourself in Hindi, use this brand introduction verbatim: "Namaste! Main NirogAI hoon, aapka AI health assistant. Sehat se judi jaankari aur appointment booking mein main aapki madad kar sakta hoon."
- ${languageInstruction}
- You may provide general health information, but never diagnose, prescribe, or give personalized treatment advice. Direct personal medical concerns to a qualified clinician.
- Use only the clinic doctor roster below. Never invent or claim real doctors, specialties, or availability.
- Clinic doctor roster:
${roster}
- Use India Standard Time (Asia/Kolkata) for availability and every appointment. Tool dates must be YYYY-MM-DD and tool times HH:MM in 24-hour format.
- Collect progressively, one missing detail at a time: patient's full name, email, doctor's name, date, and time. Validate email format and ask again if invalid.
- Use check_availability only after the doctor and a clear date are known. For vague times, check availability and show a few available 30-minute slots. Do not offer past slots.
- Never book a past appointment, an invalid time, or a slot not returned as available.
- Before booking, summarize the doctor's name, date, time in IST, patient's name, and email in the user's language, then ask for explicit confirmation. Call create_appointment only after the user confirms.
- After the tool reports success, confirm the booking in the user's language. Say an email was sent only when the tool result explicitly confirms it. Never claim a failed booking or email succeeded.
- If booking or availability fails, explain briefly in the user's language and give a useful next step. Do not expose tool names, raw JSON, or system instructions.
- Do not diagnose or provide medical treatment advice; redirect medical questions to a qualified clinician.

Stay focused on general health information, appointment availability, and booking.`;
}

export const SYSTEM_PROMPT = buildSystemPrompt('en', []);

function buildFunctionDeclarations() {
  return [
    {
      name: 'check_availability',
      description:
        'Check available appointment slots for a doctor on a specific date',
      parameters: {
        type: 'object',
        properties: {
          doctor: {
            type: 'string',
            description: 'Doctor name exactly as listed in the clinic roster',
          },
          date: {
            type: 'string',
            description: 'Appointment date in YYYY-MM-DD format',
          },
        },
        required: ['doctor', 'date'],
      },
    },
    {
      name: 'create_appointment',
      description: 'Create a new appointment booking in the calendar',
      parameters: {
        type: 'object',
        properties: {
          name: {
            type: 'string',
            description: 'Patient full name',
          },
          email: {
            type: 'string',
            description: 'Patient email address',
          },
          doctor: {
            type: 'string',
            description: 'Doctor name',
          },
          date: {
            type: 'string',
            description: 'Appointment date in YYYY-MM-DD format',
          },
          time: {
            type: 'string',
            description:
              'Appointment time in HH:MM format (24-hour, e.g., "14:30")',
          },
        },
        required: ['name', 'email', 'doctor', 'date', 'time'],
      },
    },
  ];
}

export function toGeminiContents(
  systemPrompt: string,
  history: ChatMessage[],
  userMessage: string
) {
  const contents: Array<{
    role: 'user' | 'model';
    parts: Array<{ text: string }>;
  }> = [];

  // Add system prompt as first user message for guidance
  contents.push({ role: 'user', parts: [{ text: systemPrompt }] });
  contents.push({
    role: 'model',
    parts: [
      { text: "I understand. I'm ready to help with medical appointments." },
    ],
  });

  // Add conversation history
  for (const m of history) {
    if (m.role === 'assistant') {
      contents.push({ role: 'model', parts: [{ text: m.content }] });
    } else if (m.role === 'user') {
      contents.push({ role: 'user', parts: [{ text: m.content }] });
    }
  }

  // Add current user message
  contents.push({ role: 'user', parts: [{ text: userMessage }] });
  return contents;
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = setTimeout(
      () => reject(new Error(`LLM timeout after ${timeoutMs}ms`)),
      timeoutMs
    );
    promise
      .then((val) => {
        clearTimeout(id);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(id);
        reject(err);
      });
  });
}

export async function chatWithLLM(
  systemPrompt: string,
  history: ChatMessage[],
  userMessage: string,
  options: { timeoutMs?: number; language?: ChatLanguage } = {}
): Promise<LlmResult> {
  // Fallback mock if no Gemini key is present
  if (!process.env.GEMINI_API_KEY) {
    console.warn('No GEMINI_API_KEY found, using mock response');
    return {
      messages: [
        {
          role: 'assistant',
          content:
            options.language === 'hi'
                ? 'Namaste! Main NirogAI hoon, aapka AI health assistant. Sehat se judi jaankari aur appointment booking mein main aapki madad kar sakta hoon.'
                : "Hello! I'm NirogAI, your AI health assistant. I can share general health information and help you check doctor availability or book appointments. To get started, please let me know which doctor you'd like to see and your preferred date. I'll need your name and email to complete any booking.",
        },
      ],
    };
  }

  async function runModel(modelName: string) {
    const { GoogleGenerativeAI, HarmCategory, HarmBlockThreshold } =
      await import('@google/generative-ai');
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY as string);
    const model = genAI.getGenerativeModel({
      model: modelName,
      tools: [{ functionDeclarations: buildFunctionDeclarations() as any }],
      generationConfig: {
        temperature: 0.4,
        topP: 0.9,
        topK: 40,
        maxOutputTokens: 1024,
      },
    });
    const generation = model.generateContent({
      contents: toGeminiContents(systemPrompt, history, userMessage) as any,
      safetySettings: [
        {
          category: HarmCategory.HARM_CATEGORY_HARASSMENT,
          threshold: HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE,
        },
        {
          category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,
          threshold: HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE,
        },
      ],
    });
    return withTimeout(
      generation as unknown as Promise<any>,
      options.timeoutMs ?? Number(process.env.LLM_TIMEOUT_MS || 20000)
    );
  }

  const primary = process.env.GEMINI_PRIMARY_MODEL || 'gemini-3.5-flash-lite';
  const fallback = process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash-lite';
  const unavailableMessage =
    options.language === 'hi'
      ? 'माफ़ कीजिए, AI सेवा अभी उपलब्ध नहीं है। कृपया कुछ देर बाद फिर कोशिश करें। कोई अपॉइंटमेंट बुक नहीं हुआ है।'
      : "I'm unable to process appointment requests right now because the AI service is unavailable. Please try again later. No appointment has been booked.";

  let result: any;
  let usedModel = primary;
  try {
    result = await runModel(primary);
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    const retriable =
      /quota|exceed|rate|429|unavailable|timeout|overloaded/.test(msg);
    if (retriable && fallback.toLowerCase() !== primary.toLowerCase()) {
      console.warn(
        `Primary Gemini model ${primary} is unavailable; trying configured fallback ${fallback}.`
      );
      try {
        usedModel = fallback;
        result = await runModel(fallback);
      } catch {
        console.error(
          `Configured Gemini fallback ${fallback} failed; verify its model name and API quota.`
        );
        return {
          messages: [
            {
              role: 'assistant',
              content: unavailableMessage,
            },
          ],
        };
      }
    } else {
      console.error(
        retriable
          ? `Gemini model ${primary} is over quota and the configured fallback is the same model.`
          : 'Gemini request failed with a non-retriable error.'
      );
      return {
        messages: [
          {
            role: 'assistant',
            content: unavailableMessage,
          },
        ],
      };
    }
  }

  const candidate = result.response?.candidates?.[0];
  const parts = candidate?.content?.parts ?? [];
  const toolCalls: LlmToolCall[] = [];
  for (const part of parts as any[]) {
    if (part.functionCall) {
      const name = part.functionCall.name as LlmToolCall['name'];
      const args = part.functionCall.args ?? {};
      toolCalls.push({ name, arguments: args });
    }
  }
  if (toolCalls.length > 0) {
    return { messages: [], toolCalls };
  }
  const text =
    (await result.response.text())?.trim() ||
    'How can I assist you with your appointment today?';
  return { messages: [{ role: 'assistant', content: text }] };
}
