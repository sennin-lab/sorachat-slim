// 押した場所から広がる波紋（Material の ripple）。ボタンや一覧の項目を押したときに出す。
// 一か所で受けて付けるので、部品ごとに書かなくてもよい。
const HOSTS = [
  ".icon-btn",
  ".btn-primary",
  ".btn-secondary",
  ".btn-text",
  ".btn-small",
  ".tab-btn",
  ".conv",
  ".page-row",
  ".more-list button",
  ".msg-menu > button",
  ".attach-sheet button",
  ".profile-card",
  ".composer-icon",
  ".m3-sennin",
  ".m3-cta",
  ".m3-eye",
  ".m3-fab",
  ".pill",
  ".m3-auth-back"
].join(", ");

export function installRipple() {
  document.addEventListener("pointerdown", (event) => {
    // 以前のデザインでは波紋を出さない
    if (document.documentElement.dataset.design !== "material") return;
    if (event.button > 0) return;
    const host = (event.target as Element | null)?.closest<HTMLElement>(HOSTS);
    if (!host || (host as HTMLButtonElement).disabled) return;

    host.classList.add("m3-ripple-host");
    const rect = host.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    // 波紋は、いちばん遠い角まで届く大きさにする
    const radius = Math.hypot(Math.max(x, rect.width - x), Math.max(y, rect.height - y));

    const wave = document.createElement("span");
    wave.className = "m3-ripple";
    wave.style.width = `${radius * 2}px`;
    wave.style.height = `${radius * 2}px`;
    wave.style.left = `${x - radius}px`;
    wave.style.top = `${y - radius}px`;
    host.appendChild(wave);

    const release = () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      wave.classList.add("out");
      window.setTimeout(() => wave.remove(), 320);
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
  });
}
