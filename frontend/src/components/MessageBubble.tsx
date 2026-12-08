import React from 'react';
import { ChatMessage } from '../types';
import { ChatLanguage } from '../i18n';

interface MessageBubbleProps {
  message: ChatMessage;
  position?: 'single' | 'first' | 'middle' | 'last';
  language?: ChatLanguage;
}

export const MessageBubble: React.FC<MessageBubbleProps> = ({
  message,
  position = 'single',
  language = 'en',
}) => {
  const isUser = message.sender === 'user';
  const timeStr = new Date(message.timestamp).toLocaleTimeString(
    language === 'hi' ? 'hi-IN' : 'en-IN',
    {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    }
  );

  // Parse message content for better formatting
  const formatMessageContent = (text: string) => {
    // Split by double newlines to create paragraphs
    const paragraphs = text.split('\n\n');

    return paragraphs.map((paragraph, pIndex) => {
      const lines = paragraph.split('\n');

      return (
        <div key={pIndex} className="message-paragraph">
          {lines.map((line, lIndex) => {
            // Handle bullet points
            if (
              line.trim().startsWith('•') ||
              line.trim().startsWith('✅') ||
              line.trim().startsWith('❌')
            ) {
              return (
                <div key={lIndex} className="bullet-point">
                  {line.trim()}
                </div>
              );
            }

            // Numbered list e.g. 1. Step one
            if (/^\s*\d+\.\s+/.test(line)) {
              return (
                <div key={lIndex} className="numbered-point">
                  {line.trim()}
                </div>
              );
            }

            // Handle bold text (markdown-style)
            // Also handle inline code `code` and links [text](url)
            const parts = line.split(
              /(\*\*.*?\*\*|`[^`]+`|\[[^\]]+\]\([^\s)]+\))/g
            );
            const formattedLine = parts.map((part, partIndex) => {
              if (!part) return null;
              // Bold
              if (part.startsWith('**') && part.endsWith('**')) {
                return <strong key={partIndex}>{part.slice(2, -2)}</strong>;
              }
              // Inline code
              if (part.startsWith('`') && part.endsWith('`')) {
                const code = part.slice(1, -1);
                return (
                  <code key={partIndex} className="inline-code">
                    {code}
                  </code>
                );
              }
              // Link pattern
              if (
                part.startsWith('[') &&
                part.includes('](') &&
                part.endsWith(')')
              ) {
                const match = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
                if (match) {
                  const textLabel = match[1];
                  const url = match[2];
                  // Basic safety: only http/https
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
              return part;
            });

            return lIndex === 0 ? (
              formattedLine
            ) : (
              <>
                <br />
                {formattedLine}
              </>
            );
          })}
        </div>
      );
    });
  };

  return (
    <div
      className={`bubble-row ${isUser ? 'user' : 'assistant'} pos-${position}`}
    >
      <div
        className={`bubble ${isUser ? 'user' : 'assistant'} pos-${position}`}
      >
        <div className="bubble-text">{formatMessageContent(message.text)}</div>
        <div className="bubble-meta">{timeStr}</div>
      </div>
    </div>
  );
};
