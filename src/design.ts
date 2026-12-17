// デザインの切り替え。
// 「マテリアル」（既定）は material.css を読み込み、「以前のデザイン」は元の styles.css だけで表示する。
// material.css は文字列として取り込み、選ばれているときだけ <style> を追加するので、
// 以前のデザインに戻すと、マテリアル用の見た目は一切残らない。
import materialCss from "./material.css?inline";

export type Design = "material" | "classic";

const KEY = "sorachat-design";
const STYLE_ID = "sorachat-material";

export function getDesign(): Design {
  try {
    return window.localStorage.getItem(KEY) === "classic" ? "classic" : "material";
  } catch {
    return "material";
  }
}

export function setDesign(design: Design) {
  try {
    window.localStorage.setItem(KEY, design);
  } catch {
    // 保存できなくても、この回だけはそのデザインで表示される
  }
}

// 起動のとき（画面を描く前）に一度だけ呼ぶ
export function applyDesign() {
  const design = getDesign();
  document.documentElement.dataset.design = design;
  const existing = document.getElementById(STYLE_ID);
  if (design === "material") {
    if (existing) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = materialCss;
    document.head.appendChild(style);
  } else {
    existing?.remove();
  }
}
