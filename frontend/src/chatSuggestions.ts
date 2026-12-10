import { ChatLanguage } from './i18n';

export const STARTER_SUGGESTIONS = [
  'Book an appointment',
  'Check doctor availability',
  'Reschedule an appointment',
];

export const HINDI_STARTER_SUGGESTIONS = [
  'अपॉइंटमेंट बुक करें',
  'डॉक्टर की उपलब्धता जाँचें',
  'अपॉइंटमेंट की तारीख या समय बदलें',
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
  const asksToChooseTime =
    /pick one|choose (?:one|a time)|select (?:a )?(?:time|slot)|choose.*(?:time|slot)|समय चुनें|इनमें से एक समय चुनें/i.test(
      text
    );
  if (asksToChooseTime) {
    const slots = text.match(
      /\b(?:1[0-2]|0?[1-9])(?::[0-5]\d)?\s?(?:a\.?m\.?|p\.?m\.?)\b/gi
    );
    if (slots?.length) {
      return Array.from(
        new Set(slots.map((slot) => slot.trim().toUpperCase()))
      ).slice(0, 6);
    }
  }

  if (language === 'hi') {
    if (/नाम बताएं|अपना नाम|ईमेल/.test(text)) return [];
    if (/तारीख|दिनांक/.test(text)) {
      return [getTomorrowDateInIndia(now), 'दूसरी तारीख चुनें'];
    }
    return [];
  }

  if (/full name|your name|email address|your email/.test(text)) return [];
  if (/which doctor|doctor(?:'s)? name/.test(text)) {
    return ['View the clinic doctor list', 'I have a doctor in mind'];
  }
  if (/date|which day/.test(text)) {
    return [getTomorrowDateInIndia(now), 'Choose another date'];
  }
  return [];
}
