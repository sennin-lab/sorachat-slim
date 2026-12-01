import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";

// 初回ログイン後に出す、吹き出しの操作案内。終わったら二度と自動では出さない（設定の「機能紹介を見る」で再表示）
export const TOUR_KEY = "sorachat.tour.v1";

export function hasSeenTour(): boolean {
  try {
    return window.localStorage.getItem(TOUR_KEY) === "1";
  } catch {
    return true;
  }
}

function markTourSeen() {
  try {
    window.localStorage.setItem(TOUR_KEY, "1");
  } catch {
    // 保存できなくても続ける
  }
}

type Step = { target?: "talk" | "friends" | "more"; title: string; body: string };

const STEPS: Step[] = [
  {
    target: "talk",
    title: "ここでトークを開く",
    body: "下のタブでトーク・友だち・その他を行き来できます。まずはトークから見てみましょう。"
  },
  {
    target: "friends",
    title: "友だちを追加",
    body: "友だちタブから、ユーザー名やQRコードで友だちを追加できます。追加すると、すぐにトークを始められます。"
  },
  {
    target: "more",
    title: "その他の機能",
    body: "プロフィール・メモ・掲示板・YouTubeなどは、その他タブから開けます。"
  },
  {
    title: "メッセージを長押し",
    body: "メッセージを長押しすると、リアクション（👍 👎 など）・返信・引用・コピーができます。"
  },
  {
    title: "準備完了です",
    body: "使い方はいつでも、設定の「機能紹介を見る」から確かめられます。"
  }
];

export function CoachTour() {
  const [step, setStep] = useState<number | null>(() => (hasSeenTour() ? null : 0));
  const [rect, setRect] = useState<DOMRect | null>(null);

  // 今の手順が指す場所（下のタブ）を測る。画面の大きさが変わったら測り直す
  useLayoutEffect(() => {
    if (step === null) return;
    const target = STEPS[step].target;
    const measure = () => {
      const el = target ? document.querySelector(`[data-tour="tab-${target}"]`) : null;
      setRect(el ? el.getBoundingClientRect() : null);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [step]);

  if (step === null) return null;

  const current = STEPS[step];
  const last = step === STEPS.length - 1;
  const finish = () => {
    markTourSeen();
    setStep(null);
  };
  const next = () => (last ? finish() : setStep(step + 1));

  const vw = window.innerWidth;
  const width = Math.min(300, vw - 24);
  const center = rect ? rect.left + rect.width / 2 : vw / 2;
  const left = Math.min(Math.max(12, center - width / 2), vw - width - 12);
  const bottom = rect ? window.innerHeight - rect.top + 14 : 110;

  return createPortal(
    <div className="tour-layer" role="dialog" aria-label="使い方の案内">
      {rect && (
        <div
          className="tour-spot"
          style={{ left: rect.left - 6, top: rect.top - 6, width: rect.width + 12, height: rect.height + 12 }}
        />
      )}
      <div
        className={`tour-bubble${rect ? " has-arrow" : ""}`}
        style={{ left, width, bottom, ["--arrow-x" as string]: `${center - left}px` }}
      >
        <div className="tour-count">
          {step + 1} / {STEPS.length}
        </div>
        <strong>{current.title}</strong>
        <p>{current.body}</p>
        <div className="tour-actions">
          <button className="tour-skip" onClick={finish}>
            スキップ
          </button>
          <button className="tour-next" onClick={next}>
            {last ? "はじめる" : "次へ"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
