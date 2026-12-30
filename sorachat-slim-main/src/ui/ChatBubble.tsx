import { useEffect, useRef, useState } from 'react';

export type ChatBubbleProps = {
  role: 'user' | 'assistant';
  text: string;
  /** Reveal the text one character at a time, with a blinking caret. */
  stream?: boolean;
  /** Milliseconds per character when streaming. */
  speed?: number;
  onDone?: () => void;
  className?: string;
};

/** Chat message bubble. Assistant replies can stream in character by character. */
export function ChatBubble({ role, text, stream = false, speed = 28, onDone, className = '' }: ChatBubbleProps) {
  const [shown, setShown] = useState(stream ? '' : text);
  const [streaming, setStreaming] = useState(stream);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    if (!stream) {
      setShown(text);
      setStreaming(false);
      return;
    }
    setShown('');
    setStreaming(true);
    let i = 0;
    const t = setInterval(() => {
      i++;
      setShown(text.slice(0, i));
      if (i >= text.length) {
        clearInterval(t);
        setStreaming(false);
        doneRef.current?.();
      }
    }, speed);
    return () => clearInterval(t);
  }, [text, stream, speed]);

  return (
    <div className={`ui-msg ${role === 'user' ? 'me' : ''} ${className}`}>
      <div className={`ui-bubble ${streaming ? 'caret' : ''}`}>{shown}</div>
    </div>
  );
}
