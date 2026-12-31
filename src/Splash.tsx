import { useEffect, useState, type CSSProperties } from "react";

const KEY = "sorachat.splash.v1";
// 出る順番：developed → by → ひと呼吸おいて sennin
const WORDS = [
  { text: "developed", start: 0.25 },
  { text: "by", start: 0.72 },
  { text: "sennin", start: 1.15 }
];

export function shouldShowSplash(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== "1";
  } catch {
    return false;
  }
}

// 初めて起動したときだけ出す。押すと飛ばせる
export function Splash({ onDone }: { onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (!leaving) {
      const timer = window.setTimeout(() => setLeaving(true), 3400);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(KEY, "1");
      } catch {
        // 保存できないときは、次の起動でもう一度出る
      }
      onDone();
    }, 650);
    return () => window.clearTimeout(timer);
  }, [leaving, onDone]);

  return (
    <div className={`splash${leaving ? " leaving" : ""}`} onClick={() => setLeaving(true)}>
      <p className="splash-text" aria-label="developed by sennin">
        {WORDS.map(({ text, start }) => (
          // 単語ごとの「窓」の下から、1文字ずつせり上がる
          <span key={text} aria-hidden="true" className={`splash-word splash-${text}`}>
            {Array.from(text).map((c, i) => (
              <span key={i} style={{ "--d": `${start + i * 0.045}s`, "--i": i } as CSSProperties}>
                {c}
              </span>
            ))}
          </span>
        ))}
      </p>
    </div>
  );
}
