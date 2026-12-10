export type ChatLanguage = 'en' | 'hi';

export const UI_COPY = {
  en: {
    welcome:
      "Hi, I'm NirogAI. I can share general health information and help with clinic appointments. How can I help?",
    app: 'NirogAI healthcare assistant',
    composer: 'Message composer',
    subtitle: 'Health information & appointments',
    language: 'Language',
    theme: 'Toggle theme',
    online: 'Online',
    offline: 'Offline',
    serverDown: 'Server down',
    conversation: 'Conversation messages',
    suggestions: 'Suggested replies',
    startWith: 'You can start with',
    input: 'Ask about booking, availability or rescheduling…',
    inputLabel: 'Type your message',
    send: 'Send message',
    sending: 'Sending message',
    offlineAssistant: 'Working in offline assistant mode',
    scroll: 'Scroll to latest messages',
    footer: 'A clearer next step for your health.',
    doctorList: 'Choose a doctor',
    noDoctors:
      'The clinic has not configured its doctor list yet. Please contact the clinic for current options.',
    doctorsUnavailable: 'Could not load the clinic doctor list.',
    retry: 'Try again',
  },
  hi: {
    welcome:
      'नमस्ते, मैं NirogAI हूँ। मैं स्वास्थ्य जानकारी और क्लिनिक अपॉइंटमेंट में मदद कर सकता हूँ। बताइए, मैं क्या करूँ?',
    app: 'NirogAI (निरोग AI) स्वास्थ्य सहायक',
    composer: 'संदेश लिखने का स्थान',
    subtitle: 'स्वास्थ्य जानकारी और अपॉइंटमेंट',
    language: 'भाषा',
    theme: 'थीम बदलें',
    online: 'ऑनलाइन',
    offline: 'ऑफ़लाइन',
    serverDown: 'सर्वर उपलब्ध नहीं',
    conversation: 'बातचीत के संदेश',
    suggestions: 'सुझाए गए जवाब',
    startWith: 'यहाँ से शुरू करें',
    input: 'बुकिंग, उपलब्धता या समय बदलने के बारे में पूछें…',
    inputLabel: 'अपना संदेश लिखें',
    send: 'संदेश भेजें',
    sending: 'संदेश भेजा जा रहा है',
    offlineAssistant: 'ऑफ़लाइन असिस्टेंट मोड में काम कर रहा है',
    scroll: 'नए संदेश तक जाएँ',
    footer: 'स्वास्थ्य के अगले कदम के लिए सरल मार्गदर्शन।',
    doctorList: 'डॉक्टर चुनें',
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
  const appointmentRequest =
    language === 'hi'
      ? /अपॉइंटमेंट|बुक|समय बदल|तारीख बदल|डॉक्टर की उपलब्धता/i.test(userText)
      : /\b(book|booking|appointment|reschedule|availability)\b/i.test(
          userText
        );

  if (language === 'hi') {
    return appointmentRequest
      ? 'अभी अनुरोध की पुष्टि नहीं हो सकी। दोबारा कोशिश करने से पहले क्लिनिक से संपर्क करें।'
      : 'अभी चैट सेवा से संपर्क नहीं हो सका। कृपया थोड़ी देर बाद फिर कोशिश करें।';
  }
  return appointmentRequest
    ? "I couldn't verify that appointment request. Please contact the clinic before trying again."
    : "I couldn't connect just now. Please try again shortly.";
}
