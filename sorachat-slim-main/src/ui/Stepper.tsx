import { useState } from 'react';

export type StepperProps = {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  label?: string;
  className?: string;
};

/** Quantity stepper. The number rolls up when increased and down when decreased. */
export function Stepper({ value, onChange, min = 1, max = 99, step = 1, label = '数量', className = '' }: StepperProps) {
  const [dir, setDir] = useState(1);

  const set = (next: number, d: number) => {
    const v = Math.min(max, Math.max(min, next));
    if (v === value) return;
    setDir(d);
    onChange(v);
  };

  return (
    <div className={`ui-step ${className}`} role="group" aria-label={label}>
      <button type="button" onClick={() => set(value - step, -1)} disabled={value <= min} aria-label="減らす">
        −
      </button>
      <div className="ui-roll-box">
        <span key={value} className={`ui-roll-n ${dir < 0 ? 'down' : ''}`}>
          {value}
        </span>
      </div>
      <button type="button" onClick={() => set(value + step, 1)} disabled={value >= max} aria-label="増やす">
        +
      </button>
    </div>
  );
}
