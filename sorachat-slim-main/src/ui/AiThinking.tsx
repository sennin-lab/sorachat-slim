import { useEffect, useState } from 'react';

export type AiThinkingProps = {
  /** Text shown with the shimmer. */
  label?: string;
  /** If given, the text cycles through these labels. */
  labels?: readonly string[];
  /** Milliseconds between label changes. */
  interval?: number;
  className?: string;
};

/** "Thinking" indicator: bouncing dots and a shimmering label, optionally cycling through status text. */
export function AiThinking({ label = '考え中…', labels, interval = 1800, className = '' }: AiThinkingProps) {
  const [i, setI] = useState(0);

  useEffect(() => {
    if (!labels || labels.length < 2) return;
    const t = setInterval(() => setI((c) => (c + 1) % labels.length), interval);
    return () => clearInterval(t);
  }, [labels, interval]);

  const text = labels && labels.length > 0 ? labels[i % labels.length] : label;

  return (
    <div className={`ui-think ${className}`} role="status" aria-live="polite">
      <span className="ui-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span className="ui-shimmer" key={text}>
        {text}
      </span>
    </div>
  );
}
