import { useEffect, useState } from "react";
import { useExitClose } from "./useExitClose";
import { ensureStamps, stampSrc, type StampItem } from "./stampCache";
import { downloadPack, pendingPacks, usablePacks, type StoredPack } from "./stampPacks";

// スタンプの画像。端末に保存済みのものを表示する
export function StampImage({ id, size = 140 }: { id: string; size?: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void stampSrc(id).then((url) => {
      if (alive) setSrc(url);
    });
    return () => {
      alive = false;
    };
  }, [id]);
  if (!src) return <span className="stamp-fallback" style={{ width: size, height: size }} aria-hidden="true" />;
  return <img className="stamp-img" src={src} alt="スタンプ" width={size} height={size} />;
}

// スタンプを選ぶ画面（選んだ番号だけを送る）。
// 出すのは、固定のスタンプと「購入済み かつ 保存済み」のパックだけ。
// 購入済みでもまだ保存していないパックには「ダウンロードしてください」と出す。
export function StampSheet({ onPick, onClose }: { onPick: (id: string) => void; onClose: () => void }) {
  const [items, setItems] = useState<StampItem[] | null>(null);
  const [packs, setPacks] = useState<StoredPack[]>([]);
  const [pending, setPending] = useState<StoredPack[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const { closing, close } = useExitClose(onClose);

  const reload = async () => {
    setPacks(await usablePacks());
    setPending(await pendingPacks());
  };

  useEffect(() => {
    void ensureStamps().then((m) => setItems(m?.items ?? []));
    void reload();
  }, []);

  const download = async (id: string) => {
    setBusy(id);
    setError("");
    try {
      await downloadPack(id);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "ダウンロードできませんでした。");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={`sheet-backdrop${closing ? " is-closing" : ""}`} onClick={() => close()}>
      <div className={`sheet stamp-sheet${closing ? " is-closing" : ""}`} role="dialog" aria-label="スタンプ" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title-row">
          <span />
          <strong>スタンプ</strong>
          <button type="button" className="icon-btn modal-x" onClick={() => close()} aria-label="閉じる">
            ×
          </button>
        </div>
        {error && <p className="stamp-error">{error}</p>}
        {items === null ? (
          <p className="stamp-empty">読み込み中…</p>
        ) : (
          <>
            {items.length > 0 && (
              <div className="stamp-grid">
                {items.map((item) => (
                  <button key={item.id} type="button" onClick={() => onPick(item.id)}>
                    <StampImage id={item.id} size={72} />
                    <small>{item.name}</small>
                  </button>
                ))}
              </div>
            )}
            {packs.map((pack) => (
              <section key={pack.id} className="stamp-pack">
                <h4 className="stamp-pack-title">{pack.name}</h4>
                <div className="stamp-grid">
                  {(pack.items ?? []).map((item) => (
                    <button key={item.id} type="button" onClick={() => onPick(`${pack.id}/${item.id}`)}>
                      <StampImage id={`${pack.id}/${item.id}`} size={72} />
                      <small>{item.name}</small>
                    </button>
                  ))}
                </div>
              </section>
            ))}
            {pending.map((pack) => (
              <section key={pack.id} className="stamp-pack stamp-pack-pending">
                <h4 className="stamp-pack-title">{pack.name}</h4>
                <p className="muted small">使うにはダウンロードしてください</p>
                <button className="btn-small" disabled={busy === pack.id} onClick={() => void download(pack.id)}>
                  {busy === pack.id ? "ダウンロード中…" : "ダウンロード"}
                </button>
              </section>
            ))}
            {items.length === 0 && packs.length === 0 && pending.length === 0 && <p className="stamp-empty">スタンプがありません</p>}
          </>
        )}
      </div>
    </div>
  );
}
