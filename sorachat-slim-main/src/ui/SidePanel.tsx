import { useEffect, type ReactNode } from 'react';

export interface SidePanelProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children?: ReactNode;
}

export function SidePanel({ open, onClose, title, children }: SidePanelProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <>
      <div className={`ui-panel-bg${open ? ' is-open' : ''}`} onClick={onClose} />
      <aside
        className={`ui-panel${open ? ' is-open' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        aria-hidden={!open}
      >
        <div className="ui-panel-head">
          <span className="ui-panel-title">{title}</span>
          <button type="button" className="ui-panel-x" onClick={onClose} aria-label="閉じる">×</button>
        </div>
        <div className="ui-panel-body">{children}</div>
      </aside>
    </>
  );
}
