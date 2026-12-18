// 設定画面：仙人アカウントの名前・連携の状態・ポイントの残高（連携後のみ残高を出す）
import { useEffect, useState } from "react";
import "./shop.css";
import { ApiError, api, post } from "./api";

type Account = {
  linked: boolean;
  name: string | null;
  senninIdTail: string | null;
  pointsLinked: boolean;
  pointsLinkedAt: string | null;
  points: number | null;
  pointsError: string | null;
  pointsScopeLabel: string;
};

export function SenninAccountCard() {
  const [data, setData] = useState<Account | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () =>
    api<Account>("/api/sennin/account")
      .then((d) => setData(d))
      .catch((e) => setError(e instanceof ApiError ? e.message : "仙人アカウントの情報を読めませんでした。"));

  useEffect(() => {
    void load();
  }, []);

  const unlink = async () => {
    setBusy(true);
    setError("");
    try {
      await api("/api/sennin/points/unlink", post());
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "取り消せませんでした。");
    } finally {
      setBusy(false);
    }
  };

  if (!data) {
    return (
      <div className="shop-root">
        <div className="shop-panel">{error || "読み込み中…"}</div>
      </div>
    );
  }

  return (
    <div className="shop-root">
      <section className="shop-panel">
        <dl className="shop-kv">
          <dt>アカウント名</dt>
          <dd>{data.name ?? "—"}</dd>
          <dt>仙人アカウントID</dt>
          <dd>{data.senninIdTail ? `（末尾）${data.senninIdTail}` : "—"}</dd>
          <dt>ポイントの連携</dt>
          <dd>
            {data.pointsLinked ? <span className="shop-pill ok">連携済み</span> : <span className="shop-pill">未連携</span>}
          </dd>
          <dt>ポイント残高</dt>
          <dd className="shop-price" style={{ fontSize: 18 }}>
            {data.pointsLinked ? (data.points !== null ? `${data.points.toLocaleString("ja-JP")} pt` : "取得できません") : "—"}
          </dd>
        </dl>
        {data.pointsError && <p className="shop-error">{data.pointsError}</p>}
        {error && <p className="shop-error">{error}</p>}
        <p className="shop-muted">許可の内容：{data.pointsScopeLabel}</p>
        <div className="shop-buy-actions" style={{ marginTop: 8 }}>
          {data.pointsLinked ? (
            <button type="button" className="shop-btn danger" disabled={busy} onClick={() => void unlink()}>
              ポイントの連携を取り消す
            </button>
          ) : (
            <a className="shop-btn filled" href="/api/sennin/points/link">
              ポイントを使えるように連携
            </a>
          )}
        </div>
      </section>
    </div>
  );
}
