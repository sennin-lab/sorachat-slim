import { useState } from 'react';

export type RatingProps = {
  value: number;
  onChange?: (value: number) => void;
  max?: number;
  readOnly?: boolean;
  showValue?: boolean;
  className?: string;
};

/** Star rating: hover previews the stars, a click picks and pops the star. */
export function Rating({ value, onChange, max = 5, readOnly = false, showValue = true, className = '' }: RatingProps) {
  const [hover, setHover] = useState<number | null>(null);
  const [pop, setPop] = useState<number | null>(null);
  const shown = hover ?? value;

  return (
    <div className={`ui-rate ${className}`} role="radiogroup" onMouseLeave={() => setHover(null)}>
      {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={n === value}
          aria-label={`${n}つ星`}
          disabled={readOnly}
          className={`${n <= shown ? 'on' : ''} ${pop === n ? 'pop' : ''}`}
          onMouseEnter={() => !readOnly && setHover(n)}
          onClick={() => {
            if (readOnly) return;
            onChange?.(n);
            setPop(n);
          }}
          onAnimationEnd={() => setPop(null)}
        >
          ★
        </button>
      ))}
      {showValue && (
        <span className="ui-rate-txt">
          {value} / {max}
        </span>
      )}
    </div>
  );
}
