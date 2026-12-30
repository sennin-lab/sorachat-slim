import type { ReactNode } from 'react';

export type SegmentedProps<T extends string> = {
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  /** Custom label for each option. Defaults to the option value. */
  renderOption?: (option: T) => ReactNode;
  className?: string;
};

/** Segmented control. The indicator slides to the selected segment. */
export function Segmented<T extends string>({ options, value, onChange, renderOption, className = '' }: SegmentedProps<T>) {
  const idx = Math.max(0, options.indexOf(value));

  return (
    <div className={`ui-seg ${className}`} role="tablist">
      <span
        className="ui-seg-ind"
        style={{
          width: `calc((100% - 8px) / ${options.length})`,
          transform: `translateX(${idx * 100}%)`,
        }}
      />
      {options.map((o) => (
        <button
          key={o}
          type="button"
          role="tab"
          aria-selected={o === value}
          className={`ui-seg-btn ${o === value ? 'active' : ''}`}
          onClick={() => onChange(o)}
        >
          {renderOption ? renderOption(o) : o}
        </button>
      ))}
    </div>
  );
}
