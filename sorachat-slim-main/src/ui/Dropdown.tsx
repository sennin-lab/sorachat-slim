import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

export type DropdownItem = { divider: true } | { label: string; onSelect?: () => void; danger?: boolean; divider?: false };

export type DropdownProps = {
  trigger: ReactNode;
  items: DropdownItem[];
  align?: 'left' | 'right';
  className?: string;
};

/** Dropdown menu. The panel wipes open with clip-path; items fade in one by one. Closes on outside click or Esc. */
export function Dropdown({ trigger, items, align = 'left', className = '' }: DropdownProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('click', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <div className={`ui-dropdown ${open ? 'open' : ''} ${className}`} ref={ref}>
      <button type="button" className="ui-dropdown-trigger" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {trigger}
      </button>
      <div className={`ui-dropdown-menu ${align === 'right' ? 'right' : ''}`} role="menu">
        {items.map((it, i) =>
          'divider' in it && it.divider ? (
            <div key={`d-${i}`} className="ui-dropdown-divider" />
          ) : (
            <button
              key={`${'label' in it ? it.label : ''}-${i}`}
              type="button"
              role="menuitem"
              className={`ui-dropdown-item ${'danger' in it && it.danger ? 'danger' : ''}`}
              style={{ '--i': i } as CSSProperties}
              onClick={() => {
                if ('label' in it) it.onSelect?.();
                setOpen(false);
              }}
            >
              {'label' in it ? it.label : null}
            </button>
          ),
        )}
      </div>
    </div>
  );
}
