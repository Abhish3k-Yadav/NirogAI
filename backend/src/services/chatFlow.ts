import type { ChatLanguage, ChatMessage } from '../types.js';

export interface BookingDetails {
  name: string;
  email: string;
  doctor: string;
  date: string;
  time: string;
}

export interface ClinicDoctorEntry {
  name: string;
  specialty: string;
}

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const timeTokenPattern = /\b(1[0-2]|0?[1-9]):([0-5]\d)\s*(AM|PM)\b/gi;

function findLastMessageIndex(
  history: ChatMessage[],
  predicate: (message: ChatMessage) => boolean,
  beforeIndex = history.length
): number {
  for (let index = beforeIndex - 1; index >= 0; index -= 1) {
    if (predicate(history[index])) return index;
  }
  return -1;
}

function parseTime(value: string): string | null {
  const trimmed = value.trim();
  const amPm = trimmed.match(
    /^(1[0-2]|0?[1-9]):([0-5]\d)\s*(AM|PM)$/i
  );
  if (amPm) {
    let hour = Number(amPm[1]) % 12;
    if (amPm[3].toUpperCase() === 'PM') hour += 12;
    return `${String(hour).padStart(2, '0')}:${amPm[2]}`;
  }

  const twentyFourHour = trimmed.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  return twentyFourHour ? `${twentyFourHour[1]}:${twentyFourHour[2]}` : null;
}

function formatTime(value: string): string {
  const parsed = parseTime(value);
  if (!parsed) return value;
  const [hours, minutes] = parsed.split(':').map(Number);
  const suffix = hours >= 12 ? 'PM' : 'AM';
  return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${suffix}`;
}

function isValidIsoDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

export function createBookingConfirmation(
  details: BookingDetails,
  language: ChatLanguage
): string {
  const time = formatTime(details.time);
  return language === 'hi'
    ? `पुष्टि करें: ${details.doctor} के साथ ${details.date} को ${time} IST पर ${details.name} (${details.email}) की अपॉइंटमेंट बुक करूँ? “हाँ” लिखें। अभी बुकिंग नहीं हुई है।`
    : `Confirm: book ${details.doctor} for ${details.date} at ${time} IST for ${details.name} (${details.email})? Reply "Yes" to book. No booking has been made yet.`;
}

export function getEmailTurnBookingConfirmation(
  history: ChatMessage[],
  currentMessage: string,
  doctorRoster: ClinicDoctorEntry[],
  language: ChatLanguage
): string | null {
  const email = currentMessage.trim();
  if (!emailPattern.test(email)) return null;

  const lastAssistantIndex = findLastMessageIndex(
    history,
    (item) => item.role === 'assistant'
  );
  const emailPromptIndex = findLastMessageIndex(
    history,
    (item) =>
      item.role === 'assistant' &&
      /email(?: address| id)?|ईमेल/i.test(item.content)
  );
  if (
    emailPromptIndex < 0 ||
    emailPromptIndex !== lastAssistantIndex
  ) {
    return null;
  }

  const namePromptIndex = findLastMessageIndex(
    history,
    (item) =>
      item.role === 'assistant' &&
      /full name|your name|patient name|पूरा नाम|नाम/i.test(item.content),
    emailPromptIndex
  );
  if (
    namePromptIndex < 0 ||
    emailPromptIndex !== namePromptIndex + 2 ||
    history[namePromptIndex + 1]?.role !== 'user'
  ) {
    return null;
  }

  const patientName = history
    .slice(namePromptIndex + 1, emailPromptIndex)
    .filter((item) => item.role === 'user')
    .map((item) => item.content.trim())
    .find((value) => value.length > 0 && value.length <= 200);
  if (!patientName || emailPattern.test(patientName)) return null;

  let availabilityIndex = -1;
  let selectedDoctor: ClinicDoctorEntry | undefined;
  let availableTimes: Set<string> | undefined;
  for (
    let index = namePromptIndex - 1;
    index >= 0 && availabilityIndex < 0;
    index -= 1
  ) {
    const item = history[index];
    if (item.role !== 'assistant') continue;

    const times = new Set(
      [...item.content.matchAll(timeTokenPattern)]
        .map((match) => parseTime(`${match[1]}:${match[2]} ${match[3]}`))
        .filter((time): time is string => time !== null)
    );
    const content = item.content.replace(/\s+/g, ' ').toLowerCase();
    const doctor = doctorRoster.find((entry) =>
      content.includes(entry.name.replace(/\s+/g, ' ').trim().toLowerCase())
    );
    if (doctor && times.size > 0) {
      availabilityIndex = index;
      selectedDoctor = doctor;
      availableTimes = times;
    }
  }
  if (
    availabilityIndex < 0 ||
    !selectedDoctor ||
    !availableTimes ||
    availableTimes.size === 0
  ) {
    return null;
  }

  let date: string | undefined;
  for (let index = availabilityIndex - 1; index >= 0; index -= 1) {
    if (history[index].role !== 'user') continue;
    const match = history[index].content.match(/\b\d{4}-\d{2}-\d{2}\b/);
    if (match && isValidIsoDate(match[0])) {
      date = match[0];
      break;
    }
  }
  if (!date) return null;

  let selectedTime: string | undefined;
  for (let index = namePromptIndex - 1; index > availabilityIndex; index -= 1) {
    if (history[index].role !== 'user') continue;
    const time = parseTime(history[index].content);
    if (time && availableTimes.has(time)) {
      selectedTime = time;
      break;
    }
  }
  if (!selectedTime) return null;

  return createBookingConfirmation(
    {
      name: patientName,
      email,
      doctor: selectedDoctor.name,
      date,
      time: selectedTime,
    },
    language
  );
}

export function formatDoctorRosterReply(
  text: string,
  doctorRoster: ClinicDoctorEntry[],
  language: ChatLanguage
): string | null {
  if (doctorRoster.length < 2) return null;

  const content = text.replace(/\s+/g, ' ').toLowerCase();
  const mentionedDoctors = doctorRoster.filter((doctor) =>
    content.includes(doctor.name.replace(/\s+/g, ' ').trim().toLowerCase())
  );
  if (
    mentionedDoctors.length < Math.min(3, doctorRoster.length) ||
    !/available doctors|doctors at|doctor roster|specialists|डॉक्टर|विशेषज्ञ/i.test(
      content
    )
  ) {
    return null;
  }

  const doctorLines = doctorRoster
    .map(
      (doctor, index) =>
        `${index + 1}. ${doctor.name} (${doctor.specialty})`
    )
    .join('\n');
  return language === 'hi'
    ? `क्लिनिक के विशेषज्ञ:\n\n${doctorLines}\n\nआप किस डॉक्टर से मिलना चाहेंगे?`
    : `Choose a specialist from the clinic roster:\n\n${doctorLines}\n\nWhich doctor would you like to see?`;
}
