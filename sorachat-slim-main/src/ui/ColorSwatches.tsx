import { useState } from 'react';

export interface ColorSwatchesProps {
  colors: string[];
  value?: string;
  defaultValue?: string;
  onChange?: (color: string) => void;
  label?: string;
}

export function ColorSwatches({ colors, value, defaultValue, onChange, label = '色を選択' }: ColorSwatchesProps) {
  const [inner, setInner] = useState(defaultValue ?? colors[0]);
  const current = value ?? inner;
  const pick = (c: string) => {
    setInner(c);
    onChange?.(c);
  };
  return (
    <div className="ui-swatches" role="radiogroup" aria-label={label}>
      {colors.map((c, i) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={c === current}
          aria-label={c}
          className={`ui-swatch${c === current ? ' is-on' : ''}`}
          style={{ ['--c' as string]: c, ['--i' as string]: i }}
          onClick={() => pick(c)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
        </button>
      ))}
    </div>
  );
}
