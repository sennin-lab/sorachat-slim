import { useMemo, useState } from 'react';

export type CalendarProps = {
  value?: Date | null;
  onChange?: (date: Date) => void;
  /** Seven labels starting with Sunday. */
  weekLabels?: readonly string[];
  /** Header text for a month. Defaults to a Japanese format. */
  formatMonth?: (year: number, monthIndex: number) => string;
  minDate?: Date;
  maxDate?: Date;
  className?: string;
};

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const DEFAULT_WEEK = ['日', '月', '火', '水', '木', '金', '土'] as const;
const defaultFormat = (y: number, m: number) => `${y}年${m + 1}月`;

/** Month calendar: the grid slides in from the side you navigated toward. */
export function Calendar({
  value = null,
  onChange,
  weekLabels = DEFAULT_WEEK,
  formatMonth = defaultFormat,
  minDate,
  maxDate,
  className = '',
}: CalendarProps) {
  const today = useMemo(() => new Date(), []);
  const [view, setView] = useState({ y: today.getFullYear(), m: today.getMonth() });
  const [dir, setDir] = useState(0);
  const [sel, setSel] = useState<Date | null>(value);

  const first = new Date(view.y, view.m, 1).getDay();
  const cells = Array.from({ length: 42 }, (_, i) => new Date(view.y, view.m, i - first + 1));

  const shift = (d: number) => {
    setDir(d);
    setView((v) => {
      const t = new Date(v.y, v.m + d, 1);
      return { y: t.getFullYear(), m: t.getMonth() };
    });
  };

  const disabled = (dt: Date) => (minDate !== undefined && dt < minDate) || (maxDate !== undefined && dt > maxDate);

  const pick = (dt: Date) => {
    if (disabled(dt)) return;
    setSel(dt);
    onChange?.(dt);
  };

  return (
    <div className={`ui-cal ${className}`}>
      <div className="ui-cal-head">
        <button type="button" className="ui-cal-nav" onClick={() => shift(-1)} aria-label="前の月">
          ‹
        </button>
        <span className="ui-cal-title">{formatMonth(view.y, view.m)}</span>
        <button type="button" className="ui-cal-nav" onClick={() => shift(1)} aria-label="次の月">
          ›
        </button>
      </div>
      <div className="ui-cal-week">
        {weekLabels.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div key={`${view.y}-${view.m}`} className={`ui-cal-grid ${dir > 0 ? 'in-r' : dir < 0 ? 'in-l' : ''}`}>
        {cells.map((dt) => {
          const cls = [
            dt.getMonth() !== view.m ? 'muted' : '',
            sameDay(dt, today) ? 'today' : '',
            sel && sameDay(dt, sel) ? 'sel' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <button
              key={dt.getTime()}
              type="button"
              className={`ui-cal-day ${cls}`}
              disabled={disabled(dt)}
              onClick={() => pick(dt)}
            >
              {dt.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}
