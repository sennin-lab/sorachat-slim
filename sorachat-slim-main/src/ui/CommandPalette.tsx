import { useEffect, useState, type CSSProperties, type KeyboardEvent } from 'react';

export type Command = { label: string; shortcut?: string; run: () => void };

export type CommandPaletteProps = {
  commands: Command[];
  placeholder?: string;
  emptyText?: string;
  className?: string;
};

/** Command palette: Ctrl/Cmd+K toggles, arrows move, Enter runs, Esc closes. */
export function CommandPalette({
  commands,
  placeholder = 'コマンドを検索',
  emptyText = '一致するコマンドがありません',
  className = '',
}: CommandPaletteProps) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);

  const list = commands.filter((c) => c.label.toLowerCase().includes(q.trim().toLowerCase()));

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      }
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (open) {
      setQ('');
      setIdx(0);
    }
  }, [open]);

  const run = (c?: Command) => {
    if (!c) return;
    setOpen(false);
    c.run();
  };

  const onInputKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIdx((i) => Math.min(i + 1, list.length - 1));
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIdx((i) => Math.max(i - 1, 0));
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      run(list[idx]);
    }
  };

  if (!open) return null;

  return (
    <div className="ui-cmd-backdrop" onClick={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className={`ui-cmd-panel ${className}`} role="dialog" aria-modal="true">
        <input
          autoFocus
          className="ui-cmd-input"
          value={q}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(e) => {
            setQ(e.target.value);
            setIdx(0);
          }}
          onKeyDown={onInputKey}
        />
        <ul className="ui-cmd-list">
          {list.length === 0 && <li className="ui-cmd-empty">{emptyText}</li>}
          {list.map((c, i) => (
            <li
              key={c.label}
              className={`ui-cmd-item ${i === idx ? 'sel' : ''}`}
              style={{ '--i': i } as CSSProperties}
              onMouseEnter={() => setIdx(i)}
              onClick={() => run(c)}
            >
              <span>{c.label}</span>
              {c.shortcut && <span className="ui-kbd">{c.shortcut}</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
