import { ChatLanguage } from './i18n';

export const STARTER_SUGGESTIONS = [
  'Book an appointment',
  'Check doctor availability',
  'Which languages can I use?',
];

export const HINDI_STARTER_SUGGESTIONS = [
  'अपॉइंटमेंट बुक करें',
  'डॉक्टर की उपलब्धता जाँचें',
  'मैं कौन-सी भाषा इस्तेमाल कर सकता हूँ?',
];

export function getTomorrowDateInIndia(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  const month = Number(parts.find((part) => part.type === 'month')?.value);
  const day = Number(parts.find((part) => part.type === 'day')?.value);
  return new Date(Date.UTC(year, month - 1, day + 1))
    .toISOString()
    .slice(0, 10);
}

export function getSuggestedReplies(
  lastAssistant?: string,
  now: Date = new Date(),
  language: ChatLanguage = 'en'
): string[] {
  if (!lastAssistant) {
    return language === 'hi'
      ? HINDI_STARTER_SUGGESTIONS
      : STARTER_SUGGESTIONS;
  }
  const text = lastAssistant.toLowerCase();
  const replies = new Set<string>();

  if (language === 'hi') {
    if (text.includes('ईमेल')) replies.add('मेरा ईमेल क्यों चाहिए?');
    if (text.includes('डॉक्टर') || text.includes('डॉक्टर का नाम')) {
      replies.add('डॉक्टर की सूची दिखाएँ');
      replies.add('उपलब्धता जाँचें');
    }
    if (text.includes('तारीख')) {
      replies.add(getTomorrowDateInIndia(now));
      replies.add('दूसरी तारीख चुनें');
    }
    if (text.includes('समय')) {
      replies.add('16:00 IST');
      replies.add('उपलब्ध समय दिखाएँ');
    }
    if (replies.size === 0 && text.endsWith('?')) {
      replies.add('अपॉइंटमेंट बुक करें');
      replies.add('उपलब्धता जाँचें');
    }
    return Array.from(replies).slice(0, 4);
  }

  if (text.includes('email address') || text.includes('your email')) {
    replies.add('Why do you need my email?');
  }
  if (text.includes('which doctor') || text.includes('doctor name')) {
    replies.add('I have a doctor in mind');
    replies.add('How can I find the clinic’s doctor list?');
  }
  if (text.includes('date') || text.includes('which day')) {
    replies.add(getTomorrowDateInIndia(now));
    replies.add('I have a different date');
  }
  if (text.includes('time') || text.includes('slot')) {
    replies.add('16:00 IST');
    replies.add('Show me available times');
  }
  if (
    replies.size === 0 &&
    (text.includes('available times') || text.includes('availability'))
  ) {
    replies.add('Show me available times');
    replies.add('Check another date');
  }
  if (replies.size === 0 && (text.includes('help') || text.endsWith('?'))) {
    replies.add('Book an appointment');
    replies.add('Check doctor availability');
  }

  return Array.from(replies).slice(0, 4);
}
