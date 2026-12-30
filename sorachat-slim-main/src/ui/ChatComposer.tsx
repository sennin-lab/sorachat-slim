import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';

export type ChatComposerProps = {
  onSend: (text: string) => void;
  /** Called when the send button is pressed while `busy`. */
  onStop?: () => void;
  /** While true, the button turns into a stop button. */
  busy?: boolean;
  placeholder?: string;
  /** Maximum height in pixels before the textarea scrolls. */
  maxHeight?: number;
  className?: string;
};

/** Chat input: grows with the text, Enter sends, Shift+Enter adds a line, the button morphs into stop while busy. */
export function ChatComposer({
  onSend,
  onStop,
  busy = false,
  placeholder = 'メッセージを入力（Enterで送信、Shift+Enterで改行）',
  maxHeight = 160,
  className = '',
}: ChatComposerProps) {
  const [value, setValue] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);

  const grow = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
  };

  const submit = () => {
    if (busy) {
      onStop?.();
      return;
    }
    const t = value.trim();
    if (!t) return;
    onSend(t);
    setValue('');
    requestAnimationFrame(grow);
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const onForm = (e: FormEvent) => {
    e.preventDefault();
    submit();
  };

  return (
    <form className={`ui-cmp ${className}`} onSubmit={onForm}>
      <textarea
        ref={ref}
        rows={1}
        value={value}
        placeholder={placeholder}
        aria-label="メッセージ"
        onChange={(e) => {
          setValue(e.target.value);
          grow();
        }}
        onKeyDown={onKey}
      />
      <button type="submit" className={`ui-cmp-send ${busy ? 'busy' : ''}`} aria-label={busy ? '停止' : '送信'}>
        <svg className="ic-send" viewBox="0 0 24 24">
          <path d="M5 12h13M13 6l6 6-6 6" />
        </svg>
        <svg className="ic-stop" viewBox="0 0 24 24">
          <rect x="6" y="6" width="12" height="12" rx="2" />
        </svg>
      </button>
    </form>
  );
}
