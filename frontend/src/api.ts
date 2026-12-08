import { ChatLanguage } from './i18n';

export interface BackendChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  name?: string;
}

export interface ClinicDoctor {
  name: string;
  specialty: string;
}

export interface ChatResponse {
  messages: BackendChatMessage[];
}

export async function postChat(
  message: string,
  history: BackendChatMessage[] = [],
  language: ChatLanguage = 'en'
): Promise<BackendChatMessage[]> {
  const baseUrl = import.meta.env.VITE_BACKEND_URL || 'http://localhost:3002';
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 45000);

  try {
    const res = await fetch(`${baseUrl}/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message, history, language }),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`Server error: ${res.status}`);
    }

    const data = (await res.json()) as ChatResponse;
    return data.messages ?? [];
  } catch (error) {
    console.error('API call failed:', error);
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function fetchDoctors(): Promise<ClinicDoctor[]> {
  const baseUrl = import.meta.env.VITE_BACKEND_URL || 'http://localhost:3002';
  const response = await fetch(`${baseUrl}/doctors`);
  if (!response.ok) {
    throw new Error(`Could not load clinic doctor list (${response.status})`);
  }
  const data = (await response.json()) as { doctors?: ClinicDoctor[] };
  if (
    !Array.isArray(data.doctors) ||
    data.doctors.some(
      (doctor) =>
        !doctor ||
        typeof doctor.name !== 'string' ||
        typeof doctor.specialty !== 'string'
    )
  ) {
    throw new Error('Clinic doctor list response is invalid');
  }
  return data.doctors;
}

export async function checkHealth(): Promise<boolean> {
  const baseUrl = import.meta.env.VITE_BACKEND_URL || 'http://localhost:3002';
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(`${baseUrl}/health`, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
    });

    return res.ok;
  } catch (error) {
    console.error('Health check failed:', error);
    return false;
  } finally {
    clearTimeout(timeoutId);
  }
}
