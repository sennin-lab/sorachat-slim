import { useState, type CSSProperties } from 'react';

export type TimelineEntry = { time: string; title: string; detail: string };

export type TimelineProps = {
  entries: TimelineEntry[];
  /** Index of the item open on first render, or null for none. */
  defaultOpen?: number | null;
  className?: string;
};

/** Vertical timeline: the line draws in, items stagger in, click to expand a detail row. */
export function Timeline({ entries, defaultOpen = null, className = '' }: TimelineProps) {
  const [open, setOpen] = useState<number | null>(defaultOpen);

  return (
    <ol className={`ui-tl ${className}`}>
      {entries.map((e, i) => (
        <li
          key={`${e.time}-${i}`}
          className={`ui-tl-item ${open === i ? 'open' : ''}`}
          style={{ '--i': i } as CSSProperties}
          onClick={() => setOpen(open === i ? null : i)}
        >
          <span className="ui-tl-dot" />
          <div className="ui-tl-time">{e.time}</div>
          <div className="ui-tl-title">{e.title}</div>
          <div className="ui-tl-detail">
            <div>{e.detail}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}
