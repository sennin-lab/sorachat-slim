import { useState } from "react";
import { api, post } from "./api";
import { getDesign } from "./design";
import { SENNIN_LINK_URL, snoozeSenninLink } from "./senninLink";
import type { Me } from "./types";

// 仙人アカウントが未連携のときに出す確認。
// 「連携する」→ 仙人アカウントの認可画面へ ／ 「次回表示する」→ 次に開いたとき ／ 「今後表示しない」→ 二度と出さない
export function SenninLinkPrompt({ onHidden, onLater }: { onHidden: (me: Me) => void; onLater: () => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const classic = getDesign() === "classic";

  const link = () => {
    setBusy(true);
    window.location.href = SENNIN_LINK_URL;
  };

  const hideForever = async () => {
    setBusy(true);
    setMessage("");
    try {
      onHidden(await api<Me>("/api/me", post({ senninLinkPromptHidden: true })));
    } catch {
      setMessage("設定を保存できませんでした。もう一度お試しください。");
      setBusy(false);
    }
  };

  const later = () => {
    snoozeSenninLink();
    onLater();
  };

  if (classic) {
    // 以前のデザイン：通知の確認と同じ見た目（アイコンなし）
    return (
      <div className="sheet-backdrop notify-backdrop" role="presentation">
        <div className="notify-modal" role="dialog" aria-modal="true" aria-labelledby="sennin-link-title">
          <h2 id="sennin-link-title">仙人アカウントを連携しますか？</h2>
          <p>連携すると、次回から仙人アカウントでかんたんにログインできます。連携は「設定」からいつでもできます。</p>
          {message && <p className="notice error center">{message}</p>}
          <button className="btn-primary wide" onClick={link} disabled={busy}>
            {busy ? "移動中…" : "連携する"}
          </button>
          <button className="btn-text" onClick={later} disabled={busy}>
            次回表示する
          </button>
          <button className="btn-text" onClick={() => void hideForever()} disabled={busy}>
            今後表示しない
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="m3-scrim" role="presentation">
      <div className="m3-dialog sennin-link-dialog" role="dialog" aria-modal="true" aria-labelledby="sennin-link-title">
        <h2 id="sennin-link-title" className="m3-dialog-title">
          仙人アカウントを連携しますか？
        </h2>
        <p className="m3-dialog-text">連携すると、次回から仙人アカウントでかんたんにログインできます。連携は「設定」からいつでもできます。</p>
        {message && <p className="m3-error">{message}</p>}
        <div className="m3-dialog-actions sennin-link-actions">
          <button className="btn-text sennin-link-never" onClick={() => void hideForever()} disabled={busy}>
            今後表示しない
          </button>
          <button className="btn-text" onClick={later} disabled={busy}>
            次回表示する
          </button>
          <button className="btn-primary" onClick={link} disabled={busy}>
            {busy ? "移動中…" : "連携する"}
          </button>
        </div>
      </div>
    </div>
  );
}
