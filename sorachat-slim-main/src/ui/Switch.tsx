import { useRef, useState, type PointerEvent } from "react";
import "./switch.css";

// つまみが動ける距離（px）。トラック幅 50 − つまみ 24 − 左右の余白 3×2
const TRAVEL = 20;
// これ以上動いたらドラッグとみなす（指の震えでの誤操作を防ぐ）
const DRAG_THRESHOLD = 4;

export type SwitchProps = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
};

/**
 * トグルスイッチ。
 * - タップで切り替え
 * - つまみを指で左右にドラッグでき、離した位置が半分を超えていればオン、超えなければオフ
 * - キーボード（Space / Enter）でも操作できる（button の標準の動き）
 * label 要素の中に置くと、行のテキストを押しても切り替わる
 */
export function Switch({ checked, onChange, disabled = false, className = "", ...aria }: SwitchProps) {
  // ドラッグ中のつまみ位置（px）。ドラッグしていないときは null で CSS の状態に任せる
  const [dragX, setDragX] = useState<number | null>(null);
  const drag = useRef<{ startX: number; base: number; x: number; moved: boolean } | null>(null);
  // ドラッグで操作した直後に来る click を無視するためのフラグ
  const skipClick = useRef(false);

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (disabled || e.button !== 0) return;
    skipClick.current = false;
    const base = checked ? TRAVEL : 0;
    drag.current = { startX: e.clientX, base, x: base, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    if (!d.moved && Math.abs(dx) < DRAG_THRESHOLD) return;
    d.moved = true;
    d.x = Math.min(TRAVEL, Math.max(0, d.base + dx));
    setDragX(d.x);
  };

  const endDrag = (e: PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const d = drag.current;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragX(null);
    if (!d || !d.moved) return; // ただのタップは click で処理する
    skipClick.current = true;
    if (cancelled) return;
    const next = d.x > TRAVEL / 2;
    if (next !== checked) onChange(next);
  };

  const onClick = () => {
    if (skipClick.current) {
      skipClick.current = false;
      return;
    }
    if (disabled) return;
    onChange(!checked);
  };

  const thumbStyle = dragX !== null ? { transform: `translateX(${dragX}px)`, transition: "none" } : undefined;

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={aria["aria-label"]}
      disabled={disabled}
      className={`ui-switch${checked ? " on" : ""}${dragX !== null ? " dragging" : ""} ${className}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => endDrag(e, false)}
      onPointerCancel={(e) => endDrag(e, true)}
      onClick={onClick}
    >
      <span className="ui-switch-thumb" style={thumbStyle} />
    </button>
  );
}
