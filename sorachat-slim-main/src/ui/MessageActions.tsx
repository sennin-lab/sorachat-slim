import { useState } from 'react';

export type MessageAction = 'up' | 'down' | 'copy' | 'regen';

export interface MessageActionsProps {
  onAction?: (action: MessageAction) => void;
}

const ITEMS: { key: MessageAction; label: string; d: string }[] = [
  { key: 'up', label: '良い', d: 'M7 10v11H3V10h4zM7 10l4-7a2 2 0 0 1 2 2v3h6.5a2 2 0 0 1 2 2.3l-1.4 7.5A2 2 0 0 1 17.1 19H7' },
  { key: 'down', label: '悪い', d: 'M17 14V3h4v11h-4zM17 14l-4 7a2 2 0 0 1-2-2v-3H4.5a2 2 0 0 1-2-2.3l1.4-7.5A2 2 0 0 1 6.9 5H17' },
  { key: 'copy', label: 'コピー', d: 'M9 9h11v11H9zM5 15V5a2 2 0 0 1 2-2h10' },
  { key: 'regen', label: '再生成', d: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5' },
];

export function MessageActions({ onAction }: MessageActionsProps) {
  const [active, setActive] = useState<MessageAction | null>(null);
  const [pulse, setPulse] = useState<MessageAction | null>(null);

  const press = (key: MessageAction) => {
    if (key === 'up' || key === 'down') setActive(active === key ? null : key);
    setPulse(key);
    setTimeout(() => setPulse(null), 500);
    onAction?.(key);
  };

  return (
    <div className="ui-msg-acts">
      {ITEMS.map(it => (
        <button
          key={it.key}
          type="button"
          aria-label={it.label}
          title={it.label}
          className={`ui-msg-act${active === it.key ? ' is-on' : ''}${pulse === it.key ? ' is-pulse' : ''}`}
          onClick={() => press(it.key)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={it.d} /></svg>
        </button>
      ))}
    </div>
  );
}
