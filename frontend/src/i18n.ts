export type ChatLanguage = 'en' | 'hi';

export const UI_COPY = {
  en: {
    welcome:
      "Namaste! I'm NirogAI, your AI health assistant. I can share general health information and help with appointment booking. How can I help you today?",
    app: 'NirogAI healthcare assistant',
    composer: 'Message composer',
    subtitle: 'Sehat ki baat, AI ke saath.',
    language: 'Language',
    theme: 'Toggle theme',
    online: 'Online',
    offline: 'Offline',
    serverDown: 'Server down',
    conversation: 'Conversation messages',
    suggestions: 'Suggested replies',
    startWith: 'You can start with',
    input: 'Ask about an appointment or doctor…',
    inputLabel: 'Type your message',
    send: 'Send message',
    sending: 'Sending message',
    offlineAssistant: 'Working in offline assistant mode',
    scroll: 'Scroll to latest messages',
    footer: '© NirogAI · Sehat ki baat, AI ke saath.',
    doctorList: 'Clinic doctor list',
    noDoctors:
      'The clinic has not configured its doctor list yet. Please contact the clinic for current options.',
    doctorsUnavailable: 'Could not load the clinic doctor list.',
    retry: 'Try again',
  },
  hi: {
    welcome:
      'Namaste! Main NirogAI hoon, aapka AI health assistant. Sehat se judi jaankari aur appointment booking mein main aapki madad kar sakta hoon.',
    app: 'NirogAI (निरोग AI) स्वास्थ्य सहायक',
    composer: 'संदेश लिखने का स्थान',
    subtitle: 'Sehat ki baat, AI ke saath.',
    language: 'भाषा',
    theme: 'थीम बदलें',
    online: 'ऑनलाइन',
    offline: 'ऑफ़लाइन',
    serverDown: 'सर्वर उपलब्ध नहीं',
    conversation: 'बातचीत के संदेश',
    suggestions: 'सुझाए गए जवाब',
    startWith: 'यहाँ से शुरू करें',
    input: 'अपॉइंटमेंट या डॉक्टर के बारे में पूछें…',
    inputLabel: 'अपना संदेश लिखें',
    send: 'संदेश भेजें',
    sending: 'संदेश भेजा जा रहा है',
    offlineAssistant: 'ऑफ़लाइन असिस्टेंट मोड में काम कर रहा है',
    scroll: 'नए संदेश तक जाएँ',
    footer: '© NirogAI · Sehat ki baat, AI ke saath.',
    doctorList: 'क्लिनिक के डॉक्टर',
    noDoctors:
      'क्लिनिक की डॉक्टर सूची अभी उपलब्ध नहीं है। विकल्पों के लिए कृपया क्लिनिक से संपर्क करें।',
    doctorsUnavailable: 'क्लिनिक की डॉक्टर सूची लोड नहीं हो सकी।',
    retry: 'फिर कोशिश करें',
  },
} satisfies Record<ChatLanguage, Record<string, string>>;

export function getSmartFallback(
  userText: string,
  language: ChatLanguage
): string {
  if (language === 'hi') {
    return 'माफ़ कीजिए, अभी सर्वर से संपर्क नहीं हो सका। कृपया कुछ देर बाद फिर कोशिश करें। कोई अपॉइंटमेंट बुक नहीं हुआ है।';
  }

  const text = userText.toLowerCase();
  if (
    text.includes('book') ||
    text.includes('schedule') ||
    text.includes('appointment')
  ) {
    return "I'd be happy to help you book an appointment. Please share your full name, email, the doctor's name from the clinic list, and your preferred date and time.";
  }
  if (
    text.includes('available') ||
    text.includes('availability') ||
    text.includes('free') ||
    text.includes('open')
  ) {
    return 'I can check availability. Please share the name of a doctor from the clinic list and your preferred date (YYYY-MM-DD).';
  }
  if (
    text.includes('cancel') ||
    text.includes('reschedule') ||
    text.includes('change')
  ) {
    return 'I can’t change or cancel appointments in chat yet. Please contact your clinic directly and include your appointment reference number.';
  }
  return 'I can help you check a clinic doctor’s availability or book an appointment. Tell me what you need, and I’ll guide you through the next step.';
}
