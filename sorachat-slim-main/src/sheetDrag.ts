// 下から出るシート（ボトムモーダル）を、指に追従させて下へ引くと閉じられるようにする。
// 各シートのコードは書き換えず、画面全体に一度だけ入れる（main.tsx で installSheetDrag() を呼ぶ）。
// 対象は .sheet と .msg-menu（どちらも .sheet-backdrop の中にある）。

const CLOSE_RATIO = 0.35; // シートの高さの35%以上引いたら閉じる
const FLICK_SPEED = 0.5; // px/ms。これより速く下へ弾けば、距離が短くても閉じる
const FLICK_MIN_PX = 24; // 弾いたと判断するには、最低この距離は引いていること
const START_SLOP = 8; // この距離（px）動いてから、引き始めたと判断する
const SNAP_MS = 320; // 閉じずに戻すときの時間

type Drag = {
  sheet: HTMLElement;
  backdrop: HTMLElement;
  startX: number;
  startY: number;
  lastY: number;
  lastT: number;
  speed: number;
  height: number;
  offset: number;
  axis: "x" | "y" | null;
  active: boolean; // 下へ実際に引き始めたか
};

let drag: Drag | null = null;

function sheetFrom(target: Element): { sheet: HTMLElement; backdrop: HTMLElement } | null {
  const sheet = target.closest<HTMLElement>(".sheet, .msg-menu");
  if (!sheet || sheet.classList.contains("is-closing")) return null;
  const backdrop = sheet.closest<HTMLElement>(".sheet-backdrop");
  if (!backdrop) return null;
  return { sheet, backdrop };
}

// 指の下に、まだ上へ送れる中身があるなら引かない（中身のスクロールを優先する）
function innerScrolled(target: Element, sheet: HTMLElement): boolean {
  let el: Element | null = target;
  while (el && el !== sheet) {
    if (el instanceof HTMLElement && el.scrollTop > 0) return true;
    el = el.parentElement;
  }
  return sheet.scrollTop > 0;
}

function onTouchStart(e: TouchEvent) {
  if (e.touches.length !== 1) {
    drag = null;
    return;
  }
  const target = e.target;
  if (!(target instanceof Element)) return;
  // 入力欄の中では、文字の選択や入力を邪魔しない
  if (target.closest("input, textarea, select, [contenteditable]")) return;
  const found = sheetFrom(target);
  if (!found || innerScrolled(target, found.sheet)) return;
  const t = e.touches[0];
  drag = {
    ...found,
    startX: t.clientX,
    startY: t.clientY,
    lastY: t.clientY,
    lastT: performance.now(),
    speed: 0,
    height: found.sheet.getBoundingClientRect().height || 1,
    offset: 0,
    axis: null,
    active: false,
  };
  document.addEventListener("touchmove", onTouchMove, { passive: false });
}

function onTouchMove(e: TouchEvent) {
  const d = drag;
  if (!d || e.touches.length !== 1) return;
  const t = e.touches[0];
  const dx = t.clientX - d.startX;
  const dy = t.clientY - d.startY;

  if (!d.axis) {
    if (Math.abs(dx) < START_SLOP && Math.abs(dy) < START_SLOP) return;
    d.axis = Math.abs(dy) > Math.abs(dx) ? "y" : "x";
    // 横への動きや、上へのスクロールは邪魔しない
    if (d.axis === "x" || dy <= 0) {
      drag = null;
      document.removeEventListener("touchmove", onTouchMove);
      return;
    }
    d.active = true;
    d.sheet.classList.add("is-dragging");
  }
  if (!d.active) return;

  // 下へ引いた分だけ、指にぴったり追従させる（上へは動かさない）
  e.preventDefault();
  const now = performance.now();
  const dt = Math.max(1, now - d.lastT);
  d.speed = (t.clientY - d.lastY) / dt;
  d.lastY = t.clientY;
  d.lastT = now;

  const pull = Math.max(0, dy);
  d.offset = pull;
  d.sheet.style.transform = `translate3d(0, ${pull}px, 0)`;
  d.sheet.style.setProperty("--drag-y", `${pull}px`);
  const fade = Math.max(0, 1 - pull / d.height);
  d.backdrop.style.opacity = String(fade);
  d.backdrop.style.setProperty("--drag-fade", String(fade));
}

function onTouchEnd(cancelled: boolean) {
  const d = drag;
  drag = null;
  document.removeEventListener("touchmove", onTouchMove);
  if (!d || !d.active) return;

  const { sheet, backdrop } = d;
  sheet.classList.remove("is-dragging");
  const progress = d.offset / d.height;
  const flicked = d.speed > FLICK_SPEED && d.offset > FLICK_MIN_PX;
  const shouldClose = !cancelled && (progress >= CLOSE_RATIO || flicked);

  if (shouldClose) {
    // 指を離した位置から、そのまま下へ送って閉じる（閉じる動きは sheet-motion.css）。
    // 閉じる処理はシートの「×」や背景タップと同じ経路を使うので、後片付けも同じになる
    backdrop.click();
    return;
  }

  // 閉じないときは、弾みを付けて元の位置へ戻す
  sheet.style.transition = `transform ${SNAP_MS}ms cubic-bezier(0.22, 1.2, 0.36, 1)`;
  sheet.style.transform = "translate3d(0, 0, 0)";
  backdrop.style.transition = `opacity ${SNAP_MS}ms ease`;
  backdrop.style.opacity = "1";
  window.setTimeout(() => {
    sheet.style.transition = "";
    sheet.style.transform = "";
    sheet.style.removeProperty("--drag-y");
    backdrop.style.transition = "";
    backdrop.style.opacity = "";
    backdrop.style.removeProperty("--drag-fade");
  }, SNAP_MS);
}

// Esc キーで、いちばん手前のシートを閉じる（ui-components の SidePanel と同じ操作）
function onKeyDown(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  const open = document.querySelectorAll<HTMLElement>(".sheet-backdrop:not(.is-closing)");
  open[open.length - 1]?.click();
}

export function installSheetDrag() {
  if (typeof window === "undefined") return;
  document.addEventListener("touchstart", onTouchStart, { passive: true });
  document.addEventListener("touchend", () => onTouchEnd(false), { passive: true });
  document.addEventListener("touchcancel", () => onTouchEnd(true), { passive: true });
  document.addEventListener("keydown", onKeyDown);
}
