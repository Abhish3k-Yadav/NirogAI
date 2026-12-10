import React, { useEffect, useRef, useState } from 'react';
import './chat.css';
import { ChatMessage } from '../types';
import { MessageBubble } from './MessageBubble';
import {
  postChat,
  BackendChatMessage,
  checkHealth,
  ClinicDoctor,
  fetchDoctors,
} from '../api';
import {
  getSuggestedReplies,
  STARTER_SUGGESTIONS,
  HINDI_STARTER_SUGGESTIONS,
} from '../chatSuggestions';
import { ChatLanguage, getSmartFallback, UI_COPY } from '../i18n';
import { getSpecialtyEmoji } from '../doctorPresentation';

function getSavedLanguage(): ChatLanguage {
  try {
    return localStorage.getItem('language') === 'hi' ? 'hi' : 'en';
  } catch {
    return 'en';
  }
}

export const Chat: React.FC = () => {
  const [language, setLanguage] = useState<ChatLanguage>(getSavedLanguage);
  const copy = UI_COPY[language];
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      sender: 'assistant',
      text: UI_COPY[language].welcome,
      timestamp: Date.now(),
    },
  ]);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isConnected, setIsConnected] = useState(true);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [showTyping, setShowTyping] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [quickReplies, setQuickReplies] =
    useState<string[]>(
      language === 'hi' ? HINDI_STARTER_SUGGESTIONS : STARTER_SUGGESTIONS
    );
  const [doctors, setDoctors] = useState<ClinicDoctor[]>([]);
  const [doctorListError, setDoctorListError] = useState(false);
  const [isLoadingDoctors, setIsLoadingDoctors] = useState(true);
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const doctorDirectoryRef = useRef<HTMLDetailsElement | null>(null);

  async function loadDoctors() {
    setIsLoadingDoctors(true);
    try {
      setDoctors(await fetchDoctors());
      setDoctorListError(false);
    } catch (error) {
      console.error('Doctor list could not be loaded:', error);
      setDoctorListError(true);
    } finally {
      setIsLoadingDoctors(false);
    }
  }

  useEffect(() => {
    // Restore messages and theme from localStorage
    try {
      const stored = localStorage.getItem('chat_messages');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) setMessages(parsed);
      }
      const storedTheme = localStorage.getItem('theme');
      if (storedTheme === 'dark') setDarkMode(true);
    } catch {}
    loadDoctors();

    // Check backend connection on mount and periodically
    const checkConnection = async () => {
      if (!navigator.onLine) {
        setIsConnected(false);
        return;
      }
      const healthy = await checkHealth();
      setIsConnected(healthy);
    };

    checkConnection();
    const interval = setInterval(checkConnection, 30000); // Check every 30 seconds

    // Listen for online/offline events
    const handleOnline = () => {
      setIsOnline(true);
      checkConnection();
    };
    const handleOffline = () => {
      setIsOnline(false);
      setIsConnected(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      clearInterval(interval);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('language', language);
    } catch (error) {
      console.warn('Could not save chat language preference:', error);
    }
    setMessages((current) =>
      current.map((message) =>
        message.id === 'welcome' ? { ...message, text: copy.welcome } : message
      )
    );
    setQuickReplies(
      language === 'hi' ? HINDI_STARTER_SUGGESTIONS : STARTER_SUGGESTIONS
    );
  }, [copy.welcome, language]);

  useEffect(() => {
    if (listRef.current && (messages.length > 1 || showTyping)) {
      listRef.current.scrollTo({
        top: listRef.current.scrollHeight,
        behavior: 'smooth',
      });
    }
    try {
      localStorage.setItem('chat_messages', JSON.stringify(messages));
    } catch {}
  }, [messages, showTyping]);

  // Monitor scroll to toggle scroll-to-latest button
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const handler = () => {
      const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
      setShowScrollBtn(!nearBottom);
    };
    el.addEventListener('scroll', handler, { passive: true });
    handler();
    return () => el.removeEventListener('scroll', handler);
  }, []);

  function scrollToBottom() {
    const el = listRef.current;
    if (el) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }

  function toBackendHistory(msgs: ChatMessage[]): BackendChatMessage[] {
    return msgs
      .filter((m) => m.sender !== 'system')
      .slice(-16)
      .map((m) => ({
        role: m.sender === 'user' ? 'user' : 'assistant',
        content: m.text.slice(-2000),
      }));
  }

  async function sendMessage(messageText: string) {
    const text = messageText.trim();
    if (!text || isSending) return;

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      sender: 'user',
      text,
      timestamp: Date.now(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setQuickReplies([]);
    setIsSending(true);
    setShowTyping(true);

    try {
      const backendMessages = await postChat(
        text,
        toBackendHistory(messages),
        language
      );
      setIsConnected(true);
      setShowTyping(false);

      const replies: ChatMessage[] = backendMessages.map((bm) => ({
        id: crypto.randomUUID(),
        sender: bm.role === 'user' ? 'user' : 'assistant',
        text: bm.content,
        timestamp: Date.now(),
      }));

      if (replies.length > 0) {
        setMessages((prev) => {
          const next = [...prev, ...replies];
          const lastAssistant = [...replies]
            .reverse()
            .find((r) => r.sender === 'assistant');
          setQuickReplies(
            getSuggestedReplies(lastAssistant?.text, new Date(), language)
          );
          return next;
        });
      } else {
        setQuickReplies([]);
      }
    } catch (error) {
      console.error('Chat error:', error);
      setIsConnected(await checkHealth());

      setShowTyping(false);
      let errorMessage = getSmartFallback(text, language);

      const fallbackReply: ChatMessage = {
        id: crypto.randomUUID(),
        sender: 'assistant',
        text: errorMessage,
        timestamp: Date.now(),
      };
      setMessages((prev) => {
        const next = [...prev, fallbackReply];
        setQuickReplies(getSuggestedReplies(errorMessage, new Date(), language));
        return next;
      });
    } finally {
      setIsSending(false);
    }
  }

  async function onSend(e: React.FormEvent) {
    e.preventDefault();
    await sendMessage(input);
  }

  function selectDoctor(name: string) {
    const selectedDoctor = doctors.find(
      (doctor) =>
        doctor.name.replace(/\s+/g, ' ').trim().toLowerCase() ===
        name.replace(/\s+/g, ' ').trim().toLowerCase()
    );
    if (!selectedDoctor || isSending) return;

    const request =
      language === 'hi'
        ? `मुझे ${selectedDoctor.name} के साथ अपॉइंटमेंट चाहिए।`
        : `I'd like an appointment with ${selectedDoctor.name}.`;
    if (doctorDirectoryRef.current) doctorDirectoryRef.current.open = false;
    void sendMessage(request);
  }

  const handleKeyPress = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      // We can trigger the form's submit handler programmatically
      // or call onSend directly, but let's ensure the form is the single source of truth for submission.
      e.currentTarget.form?.requestSubmit();
    }
  };

  return (
    <div className={`chat-root ${darkMode ? 'dark' : ''}`} lang={language}>
      <div
        className="chat-shell"
        role="application"
        aria-label={copy.app}
      >
        <header className="chat-shell__header" role="banner">
          <div className="chat-brand">
            <div className="chat-brand__mark" aria-hidden="true">N</div>
            <div>
              <div className="chat-shell__title">NirogAI</div>
              <div className="chat-shell__subtitle">{copy.subtitle}</div>
            </div>
          </div>
          <div className="chat-shell__actions">
            <div className="language-switch" role="group" aria-label={copy.language}>
              <button
                type="button"
                className={language === 'en' ? 'active' : ''}
                aria-pressed={language === 'en'}
                onClick={() => setLanguage('en')}
              >
                EN
              </button>
              <button
                type="button"
                className={language === 'hi' ? 'active' : ''}
                aria-pressed={language === 'hi'}
                onClick={() => setLanguage('hi')}
              >
                हिंदी
              </button>
            </div>
            <div
              className={`status-dot ${isOnline && isConnected ? 'on' : 'off'}`}
            ></div>
            <span className="status-label">
              {!isOnline ? copy.offline : isConnected ? copy.online : copy.serverDown}
            </span>
            <button
              type="button"
              className="icon-btn"
              aria-label={copy.theme}
              onClick={() => setDarkMode((v) => !v)}
            >
              {darkMode ? '🌙' : '☀️'}
            </button>
          </div>
        </header>
        <details className="doctor-directory" ref={doctorDirectoryRef}>
          <summary>{copy.doctorList}</summary>
          {isLoadingDoctors ? (
            <p>{language === 'hi' ? 'सूची लोड हो रही है…' : 'Loading doctor list…'}</p>
          ) : doctorListError ? (
            <div className="doctor-directory__message">
              <span>{copy.doctorsUnavailable}</span>
              <button type="button" onClick={loadDoctors}>{copy.retry}</button>
            </div>
          ) : doctors.length === 0 ? (
            <p>{copy.noDoctors}</p>
          ) : (
            <ul>
              {doctors.map((doctor, index) => (
                <li key={doctor.name}>
                  <button
                    type="button"
                    className="doctor-directory__option"
                    disabled={isSending}
                    aria-label={
                      language === 'hi'
                        ? `${doctor.name}, ${doctor.specialty} चुनें`
                        : `Select ${doctor.name}, ${doctor.specialty}`
                    }
                    onClick={() => selectDoctor(doctor.name)}
                  >
                    <span className="doctor-directory__number">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="doctor-directory__icon" aria-hidden="true">
                      {getSpecialtyEmoji(doctor.specialty)}
                    </span>
                    <span className="doctor-directory__details">
                      <strong>{doctor.name}</strong>
                      <span>{doctor.specialty}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </details>
        <div
          ref={listRef}
          className="chat-shell__messages"
          role="log"
          aria-live="polite"
          aria-label={copy.conversation}
          aria-relevant="additions"
        >
          {messages.map((m, idx) => {
            const prev = messages[idx - 1];
            const next = messages[idx + 1];
            const showDate =
              !prev ||
              new Date(prev.timestamp).toLocaleDateString(language === 'hi' ? 'hi-IN' : 'en-IN', {
                timeZone: 'Asia/Kolkata',
              }) !==
                new Date(m.timestamp).toLocaleDateString(language === 'hi' ? 'hi-IN' : 'en-IN', {
                  timeZone: 'Asia/Kolkata',
                });
            const samePrev = prev && prev.sender === m.sender;
            const sameNext = next && next.sender === m.sender;
            let position: 'single' | 'first' | 'middle' | 'last' = 'single';
            if (samePrev && sameNext) position = 'middle';
            else if (!samePrev && sameNext) position = 'first';
            else if (samePrev && !sameNext) position = 'last';

            return (
              <React.Fragment key={m.id}>
                {showDate && (
                  <div className="date-separator">
                    <span>
                      {new Date(m.timestamp).toLocaleDateString(language === 'hi' ? 'hi-IN' : 'en-IN', {
                        dateStyle: 'long',
                        timeZone: 'Asia/Kolkata',
                      })}
                    </span>
                  </div>
                )}
                <MessageBubble
                  message={m}
                  position={position}
                  language={language}
                  doctorNames={doctors.map((doctor) => doctor.name)}
                  onSelectDoctor={selectDoctor}
                  disabled={isSending}
                />
              </React.Fragment>
            );
          })}
          {showTyping && (
            <div className="typing-row">
              <div className="typing-chip">
                <span></span>
                <span></span>
                <span></span>
              </div>
            </div>
          )}
          {quickReplies.length > 0 && (
            <div
              className="quick-replies"
              role="group"
              aria-label={copy.suggestions}
            >
              {messages.length === 1 && (
                <span className="quick-replies__label">{copy.startWith}</span>
              )}
              {quickReplies.map((qr) => (
                <button
                  key={qr}
                  type="button"
                  className="qr-btn"
                  onClick={() => void sendMessage(qr)}
                >
                  {qr}
                </button>
              ))}
            </div>
          )}
        </div>
        {showScrollBtn && (
          <button
            type="button"
            className="scroll-latest-btn"
            aria-label={copy.scroll}
            onClick={scrollToBottom}
          >
            ↓
          </button>
        )}
        <form
          onSubmit={onSend}
          className="chat-shell__input-bar"
        aria-label={copy.composer}
        >
          <div className="input-wrap">
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyPress={handleKeyPress}
              placeholder={copy.input}
              disabled={isSending}
              maxLength={1000}
              aria-label={copy.inputLabel}
            />
            <button
              type="submit"
              disabled={isSending || !input.trim()}
              className="send-btn"
              aria-label={isSending ? copy.sending : copy.send}
            >
              {isSending ? (
                <div className="mini-spinner" />
              ) : (
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <line x1="22" y1="2" x2="11" y2="13"></line>
                  <polygon points="22,2 15,22 11,13 2,9"></polygon>
                </svg>
              )}
            </button>
          </div>
          {!isConnected && (
            <div className="offline-banner">{copy.offlineAssistant}</div>
          )}
        </form>
        <footer className="chat-shell__footer" role="contentinfo">
          {copy.footer}
        </footer>
      </div>
    </div>
  );
};
