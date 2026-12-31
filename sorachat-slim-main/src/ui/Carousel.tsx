import { useEffect, useRef, useState, type ReactNode } from 'react';

export type Slide = { title: string; text?: ReactNode; background: string };

export type CarouselProps = {
  slides: Slide[];
  /** Milliseconds between automatic slides. */
  interval?: number;
  autoplay?: boolean;
  prevLabel?: string;
  nextLabel?: string;
  className?: string;
};

/** Carousel with a spring slide, rising titles, dots and optional autoplay (paused on hover). */
export function Carousel({
  slides,
  interval = 4000,
  autoplay = true,
  prevLabel = '前へ',
  nextLabel = '次へ',
  className = '',
}: CarouselProps) {
  const [i, setI] = useState(0);
  const hover = useRef(false);

  const go = (n: number) => setI((n + slides.length) % slides.length);

  useEffect(() => {
    if (!autoplay || slides.length < 2) return;
    const t = setInterval(() => {
      if (!hover.current) setI((c) => (c + 1) % slides.length);
    }, interval);
    return () => clearInterval(t);
  }, [autoplay, slides.length, interval]);

  return (
    <div
      className={`ui-car-wrap ${className}`}
      onMouseEnter={() => (hover.current = true)}
      onMouseLeave={() => (hover.current = false)}
    >
      <div className="ui-car">
        <div className="ui-car-track" style={{ transform: `translateX(${-i * 100}%)` }}>
          {slides.map((s, k) => (
            <div key={k} className={`ui-car-slide ${k === i ? 'active' : ''}`} style={{ background: s.background }}>
              <h5>{s.title}</h5>
              {s.text && <p>{s.text}</p>}
            </div>
          ))}
        </div>
      </div>
      <div className="ui-car-ctrl">
        <button type="button" className="ui-cal-nav" onClick={() => go(i - 1)} aria-label={prevLabel}>
          ‹
        </button>
        <div className="ui-car-dots">
          {slides.map((_, k) => (
            <button
              key={k}
              type="button"
              className={`ui-car-dot ${k === i ? 'on' : ''}`}
              onClick={() => go(k)}
              aria-label={`${k + 1}枚目`}
            />
          ))}
        </div>
        <button type="button" className="ui-cal-nav" onClick={() => go(i + 1)} aria-label={nextLabel}>
          ›
        </button>
      </div>
    </div>
  );
}
