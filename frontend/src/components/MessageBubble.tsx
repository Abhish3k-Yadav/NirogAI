import React from 'react';
import { ChatMessage } from '../types';
import { ChatLanguage } from '../i18n';
import { getSpecialtyEmoji } from '../doctorPresentation';

const DOCTOR_ENTRY_PATTERN =
  /^\s*(?:(?:[•*-]|\d+[.)])\s*)?(?:\*\*)?(Dr\.?\s+[^*()]+?)(?:\*\*)?(?:\s*\(([^)]+)\))?\s*$/i;

interface MessageBubbleProps {
  message: ChatMessage;
  position?: 'single' | 'first' | 'middle' | 'last';
  language?: ChatLanguage;
  doctorNames?: readonly string[];
  onSelectDoctor?: (doctorName: string) => void;
  disabled?: boolean;
}

export const MessageBubble: React.FC<MessageBubbleProps> = ({
  message,
  position = 'single',
  language = 'en',
  doctorNames = [],
  onSelectDoctor,
  disabled = false,
}) => {
  const isUser = message.sender === 'user';
  const isDoctorRoster =
    !isUser &&
    message.text
      .split(/\r?\n/)
      .filter((line) => DOCTOR_ENTRY_PATTERN.test(line)).length > 1;
  const timeStr = new Date(message.timestamp).toLocaleTimeString(
    language === 'hi' ? 'hi-IN' : 'en-IN',
    {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    }
  );

  const formatMessageContent = (text: string) => {
    const formatInline = (line: string) => {
      const parts = line.split(
        /(\*\*.*?\*\*|__.*?__|`[^`]+`|\[[^\]]+\]\([^\s)]+\))/g
      );
      return parts.map((part, partIndex) => {
        if (!part) return null;
        if (
          (part.startsWith('**') && part.endsWith('**')) ||
          (part.startsWith('__') && part.endsWith('__'))
        ) {
          return <strong key={partIndex}>{part.slice(2, -2)}</strong>;
        }
        if (part.startsWith('`') && part.endsWith('`')) {
          return (
            <code key={partIndex} className="inline-code">
              {part.slice(1, -1)}
            </code>
          );
        }
        if (part.startsWith('[') && part.includes('](') && part.endsWith(')')) {
          const match = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
          if (match) {
            const [, textLabel, url] = match;
            if (/^https?:\/\//i.test(url)) {
              return (
                <a
                  key={partIndex}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="msg-link"
                >
                  {textLabel}
                </a>
              );
            }
            return textLabel;
          }
        }
        return part.replace(/\*\*/g, '').replace(/__/g, '');
      });
    };

    const paragraphs = text.replace(/\r\n/g, '\n').split('\n\n');
    let doctorIndex = 0;

    const renderLine = (line: string, key: string, withBreak: boolean) => {
      const doctor = line.match(DOCTOR_ENTRY_PATTERN);
      if (doctor) {
        doctorIndex += 1;
        const [, rawName, rawSpecialty = ''] = doctor;
        const name = rawName.replace(/\*\*/g, '').trim();
        const specialty = rawSpecialty.trim();
        const normalizedName = name.replace(/\s+/g, ' ').toLowerCase();
        const isSelectable =
          onSelectDoctor &&
          doctorNames.some(
            (doctorName) =>
              doctorName.replace(/\s+/g, ' ').trim().toLowerCase() ===
              normalizedName
          );
        const content = (
          <>
            <span className="doctor-entry__number">
              {String(doctorIndex).padStart(2, '0')}
            </span>
            <span className="doctor-entry__icon" aria-hidden="true">
              {getSpecialtyEmoji(specialty)}
            </span>
            <span className="doctor-entry__details">
              <strong>{name}</strong>
              {specialty && (
                <span className="doctor-entry__specialty">{specialty}</span>
              )}
            </span>
          </>
        );

        return isSelectable ? (
          <button
            key={key}
            type="button"
            className="doctor-entry doctor-entry--selectable"
            disabled={disabled}
            aria-label={
              language === 'hi'
                ? `${name}, ${specialty} चुनें`
                : `Select ${name}, ${specialty}`
            }
            onClick={() => onSelectDoctor?.(name)}
          >
            {content}
          </button>
        ) : (
          <div key={key} className="doctor-entry">
            {content}
          </div>
        );
      }

      const numbered = line.match(/^\s*(\d+)[.)]\s+(.+)$/);
      if (numbered) {
        return (
          <div key={key} className="numbered-point">
            <span className="numbered-point__number">{numbered[1]}.</span>
            <span>{formatInline(numbered[2])}</span>
          </div>
        );
      }

      const bullet = line.match(/^\s*([•*-]|✅|❌)\s*(.*)$/);
      if (bullet) {
        const marker =
          bullet[1] === '•' || bullet[1] === '-' || bullet[1] === '*'
            ? '•'
            : bullet[1];
        return (
          <div key={key} className="bullet-point">
            <span className="bullet-point__marker" aria-hidden="true">
              {marker}
            </span>
            <span>{formatInline(bullet[2])}</span>
          </div>
        );
      }

      return (
        <React.Fragment key={key}>
          {withBreak && <br />}
          {formatInline(line)}
        </React.Fragment>
      );
    };

    return paragraphs.map((paragraph, pIndex) => {
      const lines = paragraph.split('\n');
      const doctorLines = lines.flatMap((line, index) =>
        DOCTOR_ENTRY_PATTERN.test(line) ? [index] : []
      );
      const firstDoctor = doctorLines[0];
      const lastDoctor = doctorLines[doctorLines.length - 1];
      const isContiguousDoctorList =
        doctorLines.length > 1 &&
        lines
          .slice(firstDoctor, lastDoctor + 1)
          .every(
            (line) => line.trim().length === 0 || DOCTOR_ENTRY_PATTERN.test(line)
          );

      if (!isContiguousDoctorList) {
        return (
          <div key={pIndex} className="message-paragraph">
            {lines.map((line, index) =>
              renderLine(line, `${pIndex}-${index}`, index > 0)
            )}
          </div>
        );
      }

      const before = lines.slice(0, firstDoctor);
      const doctors = lines.slice(firstDoctor, lastDoctor + 1);
      const after = lines.slice(lastDoctor + 1);
      return (
        <React.Fragment key={pIndex}>
          {before.length > 0 && (
            <div className="message-paragraph">
              {before.map((line, index) =>
                renderLine(line, `${pIndex}-before-${index}`, index > 0)
              )}
            </div>
          )}
          <div className="doctor-entry-grid">
            {doctors
              .map((line, index) => ({ line, index }))
              .filter(({ line }) => DOCTOR_ENTRY_PATTERN.test(line))
              .map(({ line, index }) =>
                renderLine(line, `${pIndex}-doctor-${index}`, false)
              )}
          </div>
          {after.length > 0 && (
            <div className="message-paragraph">
              {after.map((line, index) =>
                renderLine(line, `${pIndex}-after-${index}`, index > 0)
              )}
            </div>
          )}
        </React.Fragment>
      );
    });
  };

  return (
    <div
      className={`bubble-row ${isUser ? 'user' : 'assistant'} pos-${position}`}
    >
      <div
        className={`bubble ${isUser ? 'user' : 'assistant'} pos-${position}${
          isDoctorRoster ? ' bubble--doctor-list' : ''
        }`}
      >
        <div className="bubble-text">{formatMessageContent(message.text)}</div>
        <div className="bubble-meta">{timeStr}</div>
      </div>
    </div>
  );
};
