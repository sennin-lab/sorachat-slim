import type { ReactNode } from 'react';

export interface EmptyStateProps {
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: ReactNode;
}

export function EmptyState({ title, description, actionLabel, onAction, icon }: EmptyStateProps) {
  return (
    <div className="ui-empty">
      <span className="ui-empty-orb ui-empty-orb--a" aria-hidden="true" />
      <span className="ui-empty-orb ui-empty-orb--b" aria-hidden="true" />
      <div className="ui-empty-icon" aria-hidden="true">
        {icon ?? (
          <svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
        )}
      </div>
      <div className="ui-empty-title">{title}</div>
      {description && <div className="ui-empty-desc">{description}</div>}
      {actionLabel && (
        <button type="button" className="ui-btn ui-btn-primary" onClick={onAction}>{actionLabel}</button>
      )}
    </div>
  );
}
