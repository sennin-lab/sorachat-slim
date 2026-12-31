// ネイティブアプリのような指の操作（左端スワイプで戻る・シートを下げて閉じる・振動）
type Drag = { el: HTMLElement; axis: "x" | "y"; x: number; y: number; d: number; t: number; done: () => void };

export function installNative() {
  let drag: Drag | null = null;

  const release = (cancel: boolean) => {
    if (!drag) return;
    const { el, d, t, done, axis: drag_axis } = drag;
    drag = null;
    const fast = d > 30 && d / (Date.now() - t) > 0.5;
    el.style.transition = "translate .28s cubic-bezier(.22,1,.36,1)";
    const go = !cancel && (d > 100 || fast);
    el.style.translate = go ? (drag_axis === "x" ? "100% 0" : "0 100%") : "";
    const reset = () => {
      el.style.transition = "";
      el.style.translate = "";
    };
    window.setTimeout(() => {
      if (go) done();
      window.setTimeout(reset, 260);
    }, go ? 230 : 280);
  };

  document.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1) return release(true);
    const { clientX: x, clientY: y } = e.touches[0];
    const target = e.target as HTMLElement;
    const base = { x, y, d: 0, t: Date.now() };
    if (x < 24) {
      // いちばん手前の画面の「戻る」を使う
      const back = Array.from(document.querySelectorAll<HTMLElement>('[aria-label="戻る"], .back-btn'))
        .filter((b) => b.offsetParent !== null || b.getClientRects().length)
        .pop();
      const el = back?.closest<HTMLElement>(".page") ?? back?.closest(".chat-head")?.parentElement;
      if (back && el && el.contains(target)) drag = { ...base, el, axis: "x", done: () => back.click() };
      return;
    }
    const sheet = target.closest<HTMLElement>(".sheet");
    const layer = sheet?.closest<HTMLElement>(".sheet-backdrop:not(.confirm-backdrop):not(.notify-backdrop)");
    if (!sheet || !layer || target.closest("input, textarea")) return;
    // 中身がスクロール中のときは、引き下げない
    for (let n: HTMLElement | null = target; n && n !== layer; n = n.parentElement) if (n.scrollTop > 0) return;
    drag = { ...base, el: sheet, axis: "y", done: () => layer.click() };
  }, { passive: true });

  document.addEventListener("touchmove", (e) => {
    if (!drag) return;
    const dx = e.touches[0].clientX - drag.x;
    const dy = e.touches[0].clientY - drag.y;
    const [main, cross] = drag.axis === "x" ? [dx, dy] : [dy, dx];
    if (drag.d === 0 && (main < 0 || Math.abs(cross) > Math.abs(main))) {
      drag = null;
      return;
    }
    drag.d = Math.max(0, main);
    drag.el.style.translate = drag.axis === "x" ? `${drag.d}px 0` : `0 ${drag.d}px`;
  }, { passive: true });

  document.addEventListener("touchend", () => release(false));
  document.addEventListener("touchcancel", () => release(true));

  // 軽い振動（対応している端末だけ）
  document.addEventListener("pointerup", (e) => {
    if (e.pointerType === "touch" && (e.target as HTMLElement).closest(".tab-btn, .send-btn, .plus, .attach-menu button"))
      navigator.vibrate?.(8);
  });

  // タブの切り替え：選んだ方向から中身がすべり込む
  document.addEventListener("click", (e) => {
    const tab = (e.target as HTMLElement).closest<HTMLElement>(".tab-btn");
    const nav = tab?.parentElement;
    if (!tab || !nav || tab.classList.contains("on") || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const tabs = Array.from(nav.children);
    const dir = tabs.indexOf(tab) > tabs.findIndex((t) => t.classList.contains("on")) ? 1 : -1;
    const panel = nav.previousElementSibling;
    requestAnimationFrame(() =>
      panel?.animate([{ opacity: 0, translate: `${dir * 24}px 0` }, { opacity: 1, translate: "0 0" }], {
        duration: 320,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)"
      })
    );
  }, true);

  // ステータスバーの色を、ライト／ダークに合わせる
  const paint = () =>
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute("content", getComputedStyle(document.body).backgroundColor);
  new MutationObserver(paint).observe(document.documentElement, { attributeFilter: ["data-theme"] });
  requestAnimationFrame(paint);
}
