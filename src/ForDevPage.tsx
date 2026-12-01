import { useEffect, useState, type FormEvent } from "react";
import { ApiError, api, post } from "./api";
import type { Me } from "./types";

// /fordev：開発者へのお問い合わせと、欲しい機能のご要望を送るページ。届いた内容は管理者パネルで確認できる
type Kind = "contact" | "feature";

export function ForDevPage() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [kind, setKind] = useState<Kind>("feature");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [contact, setContact] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  useEffect(() => {
    api<Me>("/api/me")
      .then(setMe)
      .catch(() => setMe(null));
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/feedback", post({ kind, title, body, contact }));
      setSent(true);
      setTitle("");
      setBody("");
      setContact("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "送信できませんでした。通信を確かめてもう一度お試しください。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="fordev-page">
      <header className="fordev-head">
        <h1>SoraChat へのお問い合わせ・ご要望</h1>
        <p className="muted">不具合・質問・「こんな機能が欲しい」を送れます。いただいた内容は開発者が確認します。</p>
      </header>

      {me === undefined ? (
        <p className="notice center">読み込んでいます…</p>
      ) : me === null ? (
        <div className="fordev-card">
          <p>送るにはSoraChatにログインしてください。</p>
          <a className="fordev-link" href="/">
            SoraChat を開く
          </a>
        </div>
      ) : sent ? (
        <div className="fordev-card">
          <p>
            <strong>送信しました。ありがとうございます。</strong>
          </p>
          <button className="fordev-submit" onClick={() => setSent(false)}>
            もう一度送る
          </button>
        </div>
      ) : (
        <form className="fordev-card" onSubmit={(e) => void submit(e)}>
          <div className="fordev-kinds" role="group" aria-label="種類">
            <button type="button" aria-pressed={kind === "feature"} className={kind === "feature" ? "on" : ""} onClick={() => setKind("feature")}>
              欲しい機能
            </button>
            <button type="button" aria-pressed={kind === "contact"} className={kind === "contact" ? "on" : ""} onClick={() => setKind("contact")}>
              お問い合わせ
            </button>
          </div>

          <label>
            件名
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} required placeholder={kind === "feature" ? "例：トークを検索できるように" : "例：通知が届かない"} />
          </label>

          <label>
            内容
            <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} rows={6} required placeholder="具体的に書いてもらえると助かります" />
          </label>

          <label>
            連絡先（任意）
            <input value={contact} onChange={(e) => setContact(e.target.value)} maxLength={120} placeholder="返信が必要な場合のみ" />
          </label>

          {error && <p className="notice error">{error}</p>}

          <button className="fordev-submit" type="submit" disabled={busy || !title.trim() || !body.trim()}>
            {busy ? "送信中…" : "送信する"}
          </button>
        </form>
      )}
    </main>
  );
}
