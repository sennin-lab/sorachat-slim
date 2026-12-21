// スタンプショップ（全画面）：一覧・商品詳細・作者ページ・出品ページ・ポイントの説明
// 見た目は Sennin Account デザインシステム（Material Design 3）に合わせる（shop.css）。
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import "./shop.css";
import { ApiError, api, post } from "./api";
import { Icon } from "./Icon";
import { toStampImage, toStampPreview, type StampImageData } from "./stampImage";
import { downloadPack, markPurchased, packItemUrl, allStoredPacks, prefetchPack } from "./stampPacks";
import { forgetCatalog, getAuthor, getList, getPack, getReviews, previewUrl } from "./stampCatalog";
import { SenninLogo } from "./SenninLogo";

type Rating = { average: number; count: number };
type ShopPack = {
  id: string;
  name: string;
  description?: string;
  price: number;
  version: number;
  seller_name: string;
  items: { id: string; name: string; preview?: boolean }[];
  owned: boolean;
  mine: boolean;
  rating: Rating;
};
type Detail = ShopPack & { sellerId: string; sellerName: string; myReview: { rating: number; comment: string } | null };
type Review = { name: string; rating: number; comment: string; createdAt: string };
type Route = { name: "list" } | { name: "detail"; id: string } | { name: "author"; id: string } | { name: "upload" } | { name: "points" } | { name: "manage" };
// 端末の状態：ready＝購入済みで保存済み／pending＝購入済みで未保存／received＝送られてきて保存済み（未購入）
// prefetched＝購入前に暗号文だけ端末に保存した（鍵はまだ）
type StoredState = "ready" | "pending" | "received" | "prefetched";
type Stored = Record<string, StoredState>;

const titleOf = (route: Route) =>
  route.name === "list" ? "スタンプショップ" : route.name === "upload" ? "出品する" : route.name === "author" ? "作者" : route.name === "points" ? "ポイントについて" : route.name === "manage" ? "マイ商品" : "商品";

// 押したところから広がる波紋（Sennin Account の部品と同じ動き）
const RIPPLE_TARGET = ".shop-btn,.shop-fab,.shop-card,.shop-chip,.shop-icon-btn,.pay-buy";
function rippleIn(e: { target: EventTarget | null; clientX: number; clientY: number }) {
  if (!(e.target instanceof Element)) return;
  const el = e.target.closest<HTMLElement>(RIPPLE_TARGET);
  if (!el || (el as HTMLButtonElement).disabled) return;
  const r = el.getBoundingClientRect();
  const x = e.clientX - r.left;
  const y = e.clientY - r.top;
  const d = 2 * Math.hypot(Math.max(x, r.width - x), Math.max(y, r.height - y));
  const span = document.createElement("span");
  span.className = "shop-ripple";
  span.style.width = span.style.height = `${d}px`;
  span.style.left = `${x - d / 2}px`;
  span.style.top = `${y - d / 2}px`;
  el.append(span);
  window.setTimeout(() => span.remove(), 600);
}

// 残高の数字を、少しずつ増やして見せる（900ms・3次のイーズアウト）
function useCountUp(target: number, ready: boolean): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (!ready) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setValue(target);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const step = (now: number) => {
      const p = Math.min((now - start) / 900, 1);
      setValue(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, ready]);
  return value;
}

export function StampMarketSheet({ senninLinked, onClose }: { senninLinked: boolean; onClose: () => void }) {
  const [stack, setStack] = useState<Route[]>([{ name: "list" }]);
  const route = stack[stack.length - 1];
  const [snack, setSnack] = useState("");
  const { stored, refresh: refreshStored } = useStored();

  const push = (next: Route) => setStack((s) => [...s, next]);
  const back = () => (stack.length > 1 ? setStack((s) => s.slice(0, -1)) : onClose());
  const notify = useCallback((text: string) => setSnack(text), []);

  useEffect(() => {
    if (!snack) return;
    const timer = window.setTimeout(() => setSnack(""), 3200);
    return () => window.clearTimeout(timer);
  }, [snack]);

  return (
    <div className="shop-root shop-page" role="dialog" aria-label={titleOf(route)} onPointerDown={rippleIn}>
      <header className="shop-topbar">
        <button type="button" className="shop-icon-btn" onClick={back} aria-label="戻る">
          <Icon name="back" size={24} />
        </button>
        <h1 className="shop-title">{titleOf(route)}</h1>
        {route.name === "list" && senninLinked && (
          <button type="button" className="shop-btn text" onClick={() => push({ name: "manage" })}>
            マイ商品
          </button>
        )}
        {route.name === "list" && (
          <button type="button" className="shop-btn text" onClick={() => push({ name: "points" })}>
            ポイント
          </button>
        )}
      </header>
      <main className="shop-main">
        {route.name === "list" && <ListPage stored={stored} onOpen={(id) => push({ name: "detail", id })} />}
        {route.name === "points" && <PointsInfo />}
        {route.name === "manage" && <ManagePage onNotice={notify} onNew={() => push({ name: "upload" })} />}
        {route.name === "detail" && (
          <DetailPage
            key={route.id}
            id={route.id}
            senninLinked={senninLinked}
            stored={stored}
            onOpenAuthor={(id) => push({ name: "author", id })}
            onChanged={refreshStored}
            onNotice={notify}
          />
        )}
        {route.name === "author" && <AuthorPage key={route.id} id={route.id} stored={stored} onOpen={(id) => push({ name: "detail", id })} />}
        {route.name === "upload" && (
          <UploadPage
            senninLinked={senninLinked}
            onPublished={(id, name) => {
              void forgetCatalog();
              notify(`「${name}」を出品しました。`);
              setStack((s) => [...s.slice(0, -1), { name: "detail", id }]);
            }}
          />
        )}
      </main>
      {route.name === "list" && senninLinked && (
        <button type="button" className="shop-fab" onClick={() => push({ name: "upload" })}>
          <Icon name="plus" size={20} />
          出品する
        </button>
      )}
      {snack && (
        <div className="shop-snack" role="status">
          {snack}
        </div>
      )}
    </div>
  );
}

function useStored() {
  const [stored, setStored] = useState<Stored>({});
  const refresh = useCallback(async () => {
    const next: Stored = {};
    for (const p of await allStoredPacks()) {
      const saved = Boolean(p.items && p.keyB64);
      if (p.purchased) next[p.id] = saved ? "ready" : "pending";
      else if (saved) next[p.id] = "received";
      else if (p.items) next[p.id] = "prefetched";
    }
    setStored(next);
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return { stored, refresh };
}

function Stars({ value }: { value: number }) {
  const full = Math.round(value);
  return (
    <span className="shop-stars" aria-label={`評価 ${value} / 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} className={n <= full ? "" : "off"}>
          ★
        </span>
      ))}
    </span>
  );
}

// 見本（誰でも見られる・端末に保存）と、購入後の本物（端末で復号）を出し分ける
function ItemThumb({ pack, itemId, full }: { pack: { id: string; version: number }; itemId: string; full: boolean }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const load = full ? packItemUrl(pack.id, itemId) : previewUrl(pack.id, pack.version, itemId);
    void load.then((url) => alive && setSrc(url)).catch(() => alive && setSrc(null));
    return () => {
      alive = false;
    };
  }, [pack.id, pack.version, itemId, full]);

  if (src) return <img className="shop-thumb" src={src} alt="" />;
  return (
    <span className="shop-thumb-empty" aria-hidden="true">
      <Icon name="store" size={32} />
    </span>
  );
}

function PackCard({ pack, state, index, onOpen }: { pack: ShopPack; state?: StoredState; index: number; onOpen: (id: string) => void }) {
  // 購入前でも中身が分かるように、見本を最大4枚並べる
  const shown = pack.items.slice(0, 4);
  const multi = shown.length > 1;
  return (
    <button type="button" className="shop-card shop-rise" style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }} onClick={() => onOpen(pack.id)}>
      <span className={`shop-card-media${multi ? " is-multi" : ""}`}>
        {shown.length === 0 && <ItemThumb pack={pack} itemId="" full={state === "ready" || pack.mine} />}
        {shown.map((item) => (
          <span key={item.id} className="shop-card-cell">
            <ItemThumb pack={pack} itemId={item.id} full={state === "ready" || pack.mine} />
          </span>
        ))}
        {pack.items.length > 0 && <span className="shop-card-count">{pack.items.length}枚</span>}
      </span>
      <span className="shop-card-body">
        <span className="shop-card-name">{pack.name}</span>
        <span className="shop-card-author">{pack.seller_name}</span>
        <span className="shop-meta">
          <Stars value={pack.rating.average} />
          <span className="shop-price shop-price-small">{pack.price > 0 ? `${pack.price}pt` : "無料"}</span>
        </span>
        {state === "ready" || pack.owned ? <span className="shop-pill ok shop-card-state">持っています</span> : null}
      </span>
    </button>
  );
}

// ポイントの説明（仙人アカウントの仕様に基づく）
const POINT_NOTES = [
  "ポイントは、仙人アカウントの残高から使われます。",
  "残高は 0 ポイントより少なくなりません。足りないときは購入できません。",
  "使ったポイントや購入の履歴は、仙人アカウントの画面で確認できます。",
  "同じ購入が二重に引かれることはありません。",
  "ポイントを使うには「ポイントの連携」が必要です。連携はいつでも取り消せます。",
  "連携を取り消すと、このアプリからはポイントを使えなくなります。"
];

function PointsInfo() {
  return (
    <section className="shop-panel">
      <h2>ポイントについて</h2>
      <ul className="shop-notes">
        {POINT_NOTES.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
      <p className="shop-muted">連携の状態と残高は、設定の「仙人アカウント」で確認できます。</p>
    </section>
  );
}

type SortKey = "new" | "rating" | "cheap";

function ListPage({ stored, onOpen }: { stored: Stored; onOpen: (id: string) => void }) {
  const [data, setData] = useState<{ packs: ShopPack[] } | null>(null);
  const [error, setError] = useState("");
  const [sort, setSort] = useState<SortKey>("new");

  useEffect(() => {
    getList<{ packs: ShopPack[] }>()
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : "一覧を読めませんでした。"));
  }, []);

  const sorted = useMemo(() => {
    if (!data) return null;
    const list = [...data.packs];
    if (sort === "rating") list.sort((a, b) => b.rating.average - a.rating.average || b.rating.count - a.rating.count);
    if (sort === "cheap") list.sort((a, b) => a.price - b.price);
    return list;
  }, [data, sort]);

  return (
    <>
      <div className="shop-chips" role="tablist" aria-label="並べ替え">
        {(
          [
            ["new", "新着"],
            ["rating", "評価順"],
            ["cheap", "価格の安い順"]
          ] as [SortKey, string][]
        ).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={sort === key} className={`shop-chip${sort === key ? " is-on" : ""}`} onClick={() => setSort(key)}>
            {label}
          </button>
        ))}
      </div>
      <p className="shop-hint">購入する前に、スタンプの見本を見られます。</p>
      {error && <p className="shop-error">{error}</p>}
      {sorted === null && !error && <div className="shop-progress" aria-label="読み込み中" />}
      {sorted && sorted.length === 0 && <div className="shop-empty">まだスタンプがありません。「出品する」から最初の一つを出せます。</div>}
      {sorted && sorted.length > 0 && (
        <div className="shop-grid">
          {sorted.map((pack, i) => (
            <PackCard key={pack.id} pack={pack} state={stored[pack.id]} index={i} onOpen={onOpen} />
          ))}
        </div>
      )}
    </>
  );
}

// M3 の確認ダイアログ（スクリム・28dp の角・右寄せのテキストボタン）
function ShopDialog({
  title,
  children,
  actions,
  icon,
  onClose,
  danger
}: {
  title: string;
  children: ReactNode;
  actions: ReactNode;
  icon?: "store" | "lock" | "download" | "check";
  onClose: () => void;
  danger?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="shop-root shop-scrim" onClick={onClose}>
      <div className="shop-dialog" role="alertdialog" aria-modal="true" aria-labelledby="shop-dialog-title" onClick={(e) => e.stopPropagation()}>
        {icon && (
          <span className={`shop-dialog-icon${danger ? " is-danger" : ""}`} aria-hidden="true">
            <Icon name={icon} size={24} />
          </span>
        )}
        <h2 id="shop-dialog-title" className="shop-dialog-title">
          {title}
        </h2>
        <div className="shop-dialog-body">{children}</div>
        <div className="shop-dialog-actions">{actions}</div>
      </div>
    </div>
  );
}

function DetailPage({
  id,
  senninLinked,
  stored,
  onOpenAuthor,
  onChanged,
  onNotice
}: {
  id: string;
  senninLinked: boolean;
  stored: Stored;
  onOpenAuthor: (id: string) => void;
  onChanged: () => Promise<void>;
  onNotice: (text: string) => void;
}) {
  const [raw, setRaw] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [linkNeeded, setLinkNeeded] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [done, setDone] = useState(false);

  useEffect(() => {
    getPack<Detail>(id)
      .then(setRaw)
      .catch((e) => setError(e instanceof ApiError ? e.message : "商品を読めませんでした。"));
  }, [id, reload]);

  const state = stored[id];
  // 購入した記録は端末にもあるので、サーバーの答えが古くても「購入済み」として扱う
  const pack = raw && { ...raw, owned: raw.owned || state === "ready" || state === "pending" };

  // 購入前に、暗号文だけを端末に保存する（使うには購入が必要）
  const save = async () => {
    if (!pack) return;
    setBusy(true);
    setError("");
    try {
      await prefetchPack(pack.id, pack.name, pack.version);
      await onChanged();
      onNotice(`「${pack.name}」を端末に保存しました。購入すると使えます。`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存できませんでした。");
    } finally {
      setBusy(false);
    }
  };

  const buy = async () => {
    if (!pack) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/stamp-market/packs/${pack.id}/purchase`, post());
      await markPurchased(pack.id, pack.name);
      await downloadPack(pack.id);
      await onChanged();
      setDone(true);
      await new Promise((resolve) => window.setTimeout(resolve, 1500));
      setConfirm(false);
      setDone(false);
      onNotice(`「${pack.name}」を手に入れました。スタンプの一覧から使えます。`);
    } catch (e) {
      if (e instanceof ApiError && (e.code === "not_linked" || e.code === "relink")) {
        setConfirm(false);
        setLinkNeeded(e.message);
      } else {
        // 購入の画面を開いたまま、その中に理由を出す
        setError(e instanceof Error ? e.message : "購入できませんでした。");
      }
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    if (!pack) return;
    setBusy(true);
    setError("");
    try {
      await downloadPack(pack.id);
      await onChanged();
      onNotice(`「${pack.name}」をダウンロードしました。`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "ダウンロードできませんでした。");
    } finally {
      setBusy(false);
    }
  };

  if (error && !pack) return <p className="shop-error">{error}</p>;
  if (!pack) return <div className="shop-progress" aria-label="読み込み中" />;

  const priceText = pack.price > 0 ? `${pack.price} ポイント` : "無料";

  return (
    <>
      <section className="shop-hero shop-rise">
        <div className="shop-hero-media">
          <ItemThumb pack={pack} itemId={pack.items[0]?.id ?? ""} full={state === "ready" || pack.mine} />
        </div>
        <h2 className="shop-headline">{pack.name}</h2>
        <button type="button" className="shop-author-link" onClick={() => onOpenAuthor(pack.sellerId)}>
          {pack.sellerName} の商品一覧
        </button>
        <div className="shop-meta" style={{ justifyContent: "flex-start", gap: 12 }}>
          <Stars value={pack.rating.average} />
          <span className="shop-rating-text">
            {pack.rating.count > 0 ? `${pack.rating.average.toFixed(1)}（${pack.rating.count}件）` : "まだ評価がありません"}
          </span>
        </div>
      </section>

      {error && !confirm && <p className="shop-error">{error}</p>}

      <section className="shop-buy-row" aria-label="購入">
        <span className="shop-price">{priceText}</span>
        {pack.mine ? (
          <span className="shop-pill">あなたの商品</span>
        ) : pack.owned ? (
          state === "ready" ? (
            <span className="shop-pill ok">使えます</span>
          ) : (
            <button type="button" className="shop-btn filled" disabled={busy} onClick={() => void download()}>
              <Icon name="download" size={18} />
              {busy ? "ダウンロード中…" : "ダウンロード"}
            </button>
          )
        ) : (
          <div className="shop-buy-actions">
            {state === "received" && <span className="shop-pill warn">受け取ったスタンプ：購入すると使えます</span>}
            {state === "prefetched" ? (
              <span className="shop-pill ok">端末に保存済み（購入すると使えます）</span>
            ) : (
              <button type="button" className="shop-btn text" disabled={busy} onClick={() => void save()}>
                <Icon name="download" size={18} />
                {busy ? "保存中…" : "先に保存"}
              </button>
            )}
            <button type="button" className="shop-btn filled" disabled={!senninLinked || busy} onClick={() => setConfirm(true)}>
              {pack.price > 0 ? "購入する" : "入手する"}
            </button>
          </div>
        )}
      </section>
      {!senninLinked && !pack.owned && <p className="shop-muted" style={{ marginTop: 8 }}>購入には、仙人アカウントとの連携が必要です。</p>}

      <section className="shop-section">
        <h2>紹介</h2>
        {pack.description ? <p className="shop-prose">{pack.description}</p> : <p className="shop-muted">紹介文はありません。</p>}
      </section>

      <section className="shop-section">
        <h2>スタンプ一覧（{pack.items.length}枚）</h2>
        <div className="shop-stamp-grid">
          {pack.items.map((item) => (
            <div key={item.id} className="shop-stamp-tile">
              <span className="media">
                <ItemThumb pack={pack} itemId={item.id} full={state === "ready" || pack.mine} />
              </span>
              <small>{item.name}</small>
            </div>
          ))}
        </div>
        {!pack.owned && <p className="shop-muted" style={{ marginTop: 8 }}>見本の画像です。購入すると、すべての画像を使えます。</p>}
      </section>

      <ReviewSection pack={pack} onPosted={() => setReload((n) => n + 1)} onNotice={onNotice} />

      {confirm && (
        <PurchaseSheet
          pack={pack}
          busy={busy}
          error={error}
          done={done}
          onBuy={() => void buy()}
          onClose={() => !busy && setConfirm(false)}
        />
      )}

      {linkNeeded && (
        <ShopDialog
          title="ポイントの連携が必要です"
          icon="lock"
          danger
          onClose={() => setLinkNeeded(null)}
          actions={
            <>
              <button type="button" className="shop-btn text" onClick={() => setLinkNeeded(null)}>
                閉じる
              </button>
              <a className="shop-btn filled" href="/api/sennin/points/link">
                連携する
              </a>
            </>
          }
        >
          <p>{linkNeeded}</p>
          <p className="shop-muted">連携では、仙人アカウントでポイントを使う許可をお願いします。いつでも取り消せます。</p>
        </ShopDialog>
      )}
    </>
  );
}

// 購入の画面。配置は Google Play の購入画面を参考にする（上の段に商品・支払いの行・残高・注意書き・右下の「購入」）。
// 表示の名前は senninaccount（仙人アカウント）。残高は仙人アカウントから取る。
type AccountBalance = { name: string | null; pointsLinked: boolean; points: number | null; pointsError: string | null };

function PurchaseSheet({
  pack,
  busy,
  error,
  done,
  onBuy,
  onClose
}: {
  pack: Detail;
  busy: boolean;
  error: string;
  done: boolean;
  onBuy: () => void;
  onClose: () => void;
}) {
  const [account, setAccount] = useState<AccountBalance | null>(null);
  const [loadError, setLoadError] = useState("");
  const free = pack.price === 0;

  useEffect(() => {
    api<AccountBalance>("/api/sennin/account")
      .then(setAccount)
      .catch((e) => setLoadError(e instanceof Error ? e.message : "残高を読めませんでした。"));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const balance = account?.points ?? null;
  const shownBalance = useCountUp(balance ?? 0, balance !== null);
  const after = balance !== null ? balance - pack.price : null;
  const short = !free && balance !== null && balance < pack.price;
  const unknown = !free && (loadError !== "" || account === null || !account.pointsLinked || balance === null);
  const blocked = busy || short || unknown;

  let balanceText = "残高を確認しています…";
  if (loadError) balanceText = loadError;
  else if (account && !account.pointsLinked) balanceText = "ポイントの連携が必要です";
  else if (account?.pointsError) balanceText = account.pointsError;
  else if (balance !== null) balanceText = `senninaccount の残高：${shownBalance} pt`;

  return (
    <div className="shop-root shop-scrim pay-scrim" onClick={onClose}>
      <div className="pay-sheet" role="dialog" aria-modal="true" aria-labelledby="pay-title" onClick={(e) => e.stopPropagation()} onPointerDown={rippleIn}>
        {done && (
          <div className="pay-done" role="status" aria-live="polite">
            <svg className="pay-check" viewBox="0 0 52 52" aria-hidden="true">
              <circle cx="26" cy="26" r="24" />
              <path d="M15 27l7 7 15-16" />
            </svg>
            <p>手に入れました</p>
          </div>
        )}
        <header className="pay-head">
          <span id="pay-title" className="pay-brand">
            <SenninLogo size={28} />
            <span className="pay-wordmark">senninaccount</span>
          </span>
          <button type="button" className="shop-icon-btn" aria-label="閉じる" disabled={busy} onClick={onClose}>
            <Icon name="close" size={24} />
          </button>
        </header>

        <div className="pay-row pay-item">
          <span className="pay-thumb">
            <ItemThumb pack={pack} itemId={pack.items[0]?.id ?? ""} full={false} />
          </span>
          <span className="pay-item-text">
            <span className="pay-item-name">{pack.name}</span>
            <span className="pay-item-sub">
              {pack.sellerName} ・ {pack.items.length}枚のスタンプ
            </span>
          </span>
          <span className="pay-price luxe">{free ? "無料" : `${pack.price} pt`}</span>
        </div>

        {!free && (
          <div className="pay-row">
            <span className="pay-icon" aria-hidden="true">
              <Icon name="wallet" size={22} />
            </span>
            <span className="pay-row-text">
              <span className="pay-row-main">{balanceText}</span>
              {after !== null && <span className="pay-row-sub">購入後の残高：{after} pt</span>}
            </span>
          </div>
        )}

        <div className="pay-row">
          <span className="pay-icon" aria-hidden="true">
            <Icon name="check" size={22} />
          </span>
          <span className="pay-row-text">
            <span className="pay-row-main">購入すると、{pack.items.length}枚のスタンプをすべて使えます</span>
          </span>
        </div>

        {short && <p className="pay-error">ポイントが足りません（あと {pack.price - (balance ?? 0)} pt）</p>}
        {error && <p className="pay-error">{error}</p>}

        <div className="pay-foot">
          <p>[{free ? "入手" : "購入"}] を押すと完了します。</p>
          {!free && <p>ポイントは senninaccount の残高から使われます。同じ購入が二重に引かれることはありません。</p>}
        </div>

        <div className="pay-actions">
          <button type="button" className="pay-buy" disabled={blocked} onClick={onBuy}>
            {busy ? "処理しています…" : free ? "入手" : "購入"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ReviewSection({ pack, onPosted, onNotice }: { pack: Detail; onPosted: () => void; onNotice: (text: string) => void }) {
  const [reviews, setReviews] = useState<Review[] | null>(null);
  const [rating, setRating] = useState(pack.myReview?.rating ?? 0);
  const [comment, setComment] = useState(pack.myReview?.comment ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    getReviews<{ reviews: Review[] }>(pack.id)
      .then((d) => setReviews(d.reviews))
      .catch(() => setReviews([]));
  }, [pack.id, pack.myReview]);

  const canReview = pack.owned && !pack.mine;

  const submit = async () => {
    if (rating < 1) return setError("星を選んでください。");
    setBusy(true);
    setError("");
    try {
      await api(`/api/stamp-market/packs/${pack.id}/reviews`, post({ rating, comment: comment.trim() }));
      await forgetCatalog();
      onNotice("評価を投稿しました。");
      onPosted();
    } catch (e) {
      setError(e instanceof Error ? e.message : "投稿できませんでした。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="shop-section" aria-label="評価とコメント">
      <h2>評価・コメント</h2>
      <div className="shop-review-summary">
        <span className="shop-review-score">{pack.rating.count > 0 ? pack.rating.average.toFixed(1) : "–"}</span>
        <div>
          <Stars value={pack.rating.average} />
          <div className="shop-rating-text">{pack.rating.count}件の評価</div>
        </div>
      </div>

      {canReview && (
        <div className="shop-panel" style={{ marginTop: 16 }}>
          <h2>{pack.myReview ? "あなたの評価を直す" : "この商品を評価する"}</h2>
          <div className="shop-star-pick" role="group" aria-label="星の数">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" aria-pressed={rating >= n} aria-label={`${n}つ星`} onClick={() => setRating(n)}>
                ★
              </button>
            ))}
          </div>
          <label className="shop-field">
            <textarea value={comment} maxLength={300} onChange={(e) => setComment(e.target.value)} placeholder=" " />
            <span>コメント（300文字まで）</span>
          </label>
          {error && <p className="shop-error">{error}</p>}
          <button type="button" className="shop-btn filled" disabled={busy || rating < 1} onClick={() => void submit()}>
            {busy ? "投稿中…" : "評価を投稿"}
          </button>
        </div>
      )}

      {reviews === null && <div className="shop-progress" aria-label="読み込み中" style={{ marginTop: 12 }} />}
      {reviews && reviews.length === 0 && <p className="shop-muted" style={{ marginTop: 12 }}>まだコメントはありません。</p>}
      {reviews?.map((r, i) => (
        <article key={`${r.name}-${i}`} className="shop-review">
          <div className="shop-review-head">
            <strong style={{ fontWeight: 500 }}>{r.name}</strong>
            <Stars value={r.rating} />
          </div>
          <span className="shop-muted">{new Date(r.createdAt).toLocaleDateString("ja-JP")}</span>
          {r.comment && <p style={{ marginTop: 6 }}>{r.comment}</p>}
        </article>
      ))}
    </section>
  );
}

function AuthorPage({ id, stored, onOpen }: { id: string; stored: Stored; onOpen: (id: string) => void }) {
  const [data, setData] = useState<{ author: { id: string; name: string }; packs: ShopPack[] } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    getAuthor<{ author: { id: string; name: string }; packs: ShopPack[] }>(id)
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : "作者を読めませんでした。"));
  }, [id]);

  if (error) return <p className="shop-error">{error}</p>;
  if (!data) return <div className="shop-progress" aria-label="読み込み中" />;
  return (
    <>
      <section className="shop-author-head shop-rise">
        <span className="shop-avatar" aria-hidden="true">
          {data.author.name.slice(0, 1)}
        </span>
        <div>
          <h2 className="shop-headline" style={{ fontSize: 24, lineHeight: "32px" }}>
            {data.author.name}
          </h2>
          <span className="shop-muted">{data.packs.length}件の商品</span>
        </div>
      </section>
      <section className="shop-section">
        {data.packs.length === 0 ? (
          <div className="shop-empty">まだ商品がありません。</div>
        ) : (
          <div className="shop-grid">
            {data.packs.map((pack, i) => (
              <PackCard key={pack.id} pack={pack} state={stored[pack.id]} index={i} onOpen={onOpen} />
            ))}
          </div>
        )}
      </section>
    </>
  );
}

// マイ商品：自分が出品した商品の一覧。名前・紹介・価格を変える、一覧から削除する（買った人は使い続けられる）
type MinePack = {
  id: string;
  name: string;
  description: string;
  price: number;
  version: number;
  items: { id: string; name: string; preview?: boolean }[];
  hidden: boolean;
  sales: number;
};

const sendJson = (method: "PATCH" | "DELETE", body?: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) })
});

function ManagePage({ onNotice, onNew }: { onNotice: (text: string) => void; onNew: () => void }) {
  const [packs, setPacks] = useState<MinePack[] | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<MinePack | null>(null);
  const [removing, setRemoving] = useState<MinePack | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api<{ packs: MinePack[] }>("/api/stamp-market/mine");
      setPacks(data.packs);
      setError("");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "一覧を読めませんでした。");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // 変えたあとは、店の一覧の表示も取り直す
  const changed = async (text: string) => {
    await forgetCatalog();
    await load();
    onNotice(text);
  };

  const restore = async (pack: MinePack) => {
    setBusy(true);
    try {
      await api(`/api/stamp-market/packs/${pack.id}`, sendJson("PATCH", { hidden: false }));
      await changed(`「${pack.name}」をもう一度公開しました。`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "公開できませんでした。");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (pack: MinePack) => {
    setBusy(true);
    try {
      await api(`/api/stamp-market/packs/${pack.id}`, sendJson("DELETE"));
      setRemoving(null);
      await changed(`「${pack.name}」を一覧から削除しました。`);
    } catch (e) {
      setRemoving(null);
      setError(e instanceof Error ? e.message : "削除できませんでした。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="shop-manage-head">
        <p className="shop-hint">出品した商品の名前・紹介・価格を変えたり、一覧から削除したりできます。</p>
        <button type="button" className="shop-btn filled small" onClick={onNew}>
          <Icon name="plus" size={18} />
          出品する
        </button>
      </div>
      {error && <p className="shop-error">{error}</p>}
      {packs === null && !error && <div className="shop-progress" aria-label="読み込み中" />}
      {packs && packs.length === 0 && <div className="shop-empty">まだ出品していません。</div>}
      {packs && packs.length > 0 && (
        <ul className="shop-manage-list">
          {packs.map((pack, i) => (
            <li
              key={pack.id}
              className={`shop-manage-row${pack.hidden ? " is-hidden" : ""}`}
              style={{ animationDelay: `${Math.min(i, 12) * 40}ms` }}
            >
              <div className="shop-manage-thumb">
                <ItemThumb pack={pack} itemId={pack.items[0]?.id ?? ""} full={false} />
              </div>
              <div className="shop-manage-body">
                <span className="shop-manage-name">{pack.name}</span>
                <span className="shop-manage-meta">
                  <span className="shop-manage-price">{pack.price > 0 ? `${pack.price} pt` : "無料"}</span>
                  <span>{pack.sales}人が購入</span>
                  {pack.hidden && <span className="shop-pill warn">一覧から削除済み</span>}
                </span>
                <div className="shop-manage-actions">
                  <button type="button" className="shop-btn outlined small" disabled={busy} onClick={() => setEditing(pack)}>
                    <Icon name="edit" size={16} />
                    編集・価格
                  </button>
                  {pack.hidden ? (
                    <button type="button" className="shop-btn outlined small" disabled={busy} onClick={() => void restore(pack)}>
                      再び公開
                    </button>
                  ) : (
                    <button type="button" className="shop-btn danger small" disabled={busy} onClick={() => setRemoving(pack)}>
                      <Icon name="trash" size={16} />
                      削除
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <EditDialog
          pack={editing}
          onClose={() => setEditing(null)}
          onSaved={(text) => {
            setEditing(null);
            void changed(text);
          }}
        />
      )}

      {removing && (
        <ShopDialog
          title="この商品を削除しますか"
          icon="lock"
          danger
          onClose={() => !busy && setRemoving(null)}
          actions={
            <>
              <button type="button" className="shop-btn text" disabled={busy} onClick={() => setRemoving(null)}>
                やめる
              </button>
              <button type="button" className="shop-btn danger" disabled={busy} onClick={() => void remove(removing)}>
                {busy ? "削除しています…" : "削除する"}
              </button>
            </>
          }
        >
          <p>「{removing.name}」は一覧から消えます。すでに買った人は、今までどおり使えます。</p>
          <p className="shop-muted">「再び公開」で、いつでも戻せます。</p>
        </ShopDialog>
      )}
    </>
  );
}

// 商品の編集（名前・紹介・価格）。価格を変えても、すでに買った人の購入はそのまま
function EditDialog({ pack, onSaved, onClose }: { pack: MinePack; onSaved: (text: string) => void; onClose: () => void }) {
  const [name, setName] = useState(pack.name);
  const [description, setDescription] = useState(pack.description);
  const [price, setPrice] = useState(String(pack.price));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    const value = Number(price);
    if (!name.trim()) return setError("名前を入力してください。");
    if (!Number.isInteger(value) || value < 0 || value > 10000) return setError("価格は0〜10000ポイントの整数で入力してください。");
    setBusy(true);
    setError("");
    try {
      await api(`/api/stamp-market/packs/${pack.id}`, sendJson("PATCH", { name: name.trim(), description: description.trim(), price: value }));
      onSaved("商品を変えました。");
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存できませんでした。");
      setBusy(false);
    }
  };

  return (
    <ShopDialog
      title="商品を編集"
      icon="store"
      onClose={() => !busy && onClose()}
      actions={
        <>
          <button type="button" className="shop-btn text" disabled={busy} onClick={onClose}>
            やめる
          </button>
          <button type="button" className="shop-btn filled" disabled={busy} onClick={() => void save()}>
            {busy ? "保存しています…" : "保存"}
          </button>
        </>
      }
    >
      <label className="shop-field">
        <input value={name} maxLength={40} disabled={busy} onChange={(e) => setName(e.target.value)} placeholder=" " />
        <span>商品名（40文字まで）</span>
      </label>
      <label className="shop-field">
        <textarea value={description} maxLength={500} disabled={busy} onChange={(e) => setDescription(e.target.value)} placeholder=" " />
        <span>紹介文（500文字まで）</span>
      </label>
      <label className="shop-field">
        <input
          inputMode="numeric"
          value={price}
          disabled={busy}
          onChange={(e) => setPrice(e.target.value.replace(/[^0-9]/g, "").slice(0, 5))}
          placeholder=" "
        />
        <span>価格（ポイント・0で無料）</span>
        <small className="shop-help">0〜10000ポイント</small>
      </label>
      <p className="shop-muted">価格を変えても、すでに買った人の購入はそのままです。</p>
      {error && <p className="shop-error">{error}</p>}
    </ShopDialog>
  );
}

// 出品：画像は端末で縮める。見本（公開）と本体（暗号化して保存）の2つを送る
type Draft = StampImageData & { label: string; preview: string; previewB64: string };

function UploadPage({ senninLinked, onPublished }: { senninLinked: boolean; onPublished: (id: string, name: string) => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("0");
  const [images, setImages] = useState<Draft[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const pick = async (files: FileList | null) => {
    if (!files) return;
    setError("");
    const picked = [...files].slice(0, 20 - images.length);
    const next: Draft[] = [];
    for (const file of picked) {
      try {
        const data = await toStampImage(file);
        const previewB64 = await toStampPreview(file);
        next.push({ ...data, label: file.name.replace(/\.[^.]+$/, "").slice(0, 20) || "スタンプ", preview: URL.createObjectURL(data.blob), previewB64 });
      } catch (e) {
        setError(e instanceof Error ? e.message : "画像を変換できませんでした。");
      }
    }
    setImages((cur) => [...cur, ...next]);
  };

  const submit = async () => {
    const priceNumber = Number(price);
    if (!name.trim()) return setError("名前を入力してください。");
    if (!Number.isInteger(priceNumber) || priceNumber < 0 || priceNumber > 10000) return setError("価格は0〜10000ポイントの整数で入力してください。");
    if (images.length === 0) return setError("画像を1枚以上選んでください。");
    setBusy(true);
    setError("");
    try {
      const created = await api<{ id: string; name: string }>(
        "/api/stamp-market/packs",
        post({
          name: name.trim(),
          description: description.trim(),
          price: priceNumber,
          items: images.map((img, i) => ({
            id: `s${String(i + 1).padStart(2, "0")}`,
            name: img.label.trim() || `スタンプ${i + 1}`,
            mime: img.mime,
            data: img.base64,
            preview: img.previewB64
          }))
        })
      );
      onPublished(created.id, created.name);
    } catch (e) {
      setError(e instanceof Error ? e.message : "出品できませんでした。");
    } finally {
      setBusy(false);
    }
  };

  const disabled = !senninLinked || busy;

  return (
    <>
      {!senninLinked && <p className="shop-note">出品には、仙人アカウントとの連携が必要です。</p>}
      <section className="shop-panel">
        <h2>基本情報</h2>
        <label className="shop-field">
          <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} disabled={disabled} placeholder=" " />
          <span>商品名（40文字まで）</span>
        </label>
        <label className="shop-field">
          <textarea value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} disabled={disabled} placeholder=" " />
          <span>紹介文（500文字まで）</span>
        </label>
        <label className="shop-field">
          <input inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value.replace(/[^0-9]/g, "").slice(0, 5))} disabled={disabled} placeholder=" " />
          <span>価格（ポイント・0で無料）</span>
          <small className="shop-help">0〜10000ポイント</small>
        </label>
      </section>

      <section className="shop-panel">
        <h2>画像（最大20枚・静止画）</h2>
        <p className="shop-muted" style={{ marginTop: 0 }}>
          端末で縮めて、1枚 300KB 以下の画像にします。見本（誰でも見られる小さい画像）も一緒に作ります。GIF は1コマ目だけになります。
        </p>
        <label className="shop-btn outlined" style={{ cursor: disabled || images.length >= 20 ? "default" : "pointer" }}>
          <Icon name="image" size={18} />
          画像を選ぶ
          <input type="file" accept="image/*" multiple hidden disabled={disabled || images.length >= 20} onChange={(e) => void pick(e.target.files)} />
        </label>
        <div className="shop-items" style={{ marginTop: 16 }}>
          {images.map((img, i) => (
            <div key={img.preview} className="shop-item-row">
              <img src={img.preview} alt="" />
              <input
                value={img.label}
                maxLength={20}
                disabled={busy}
                onChange={(e) => setImages((cur) => cur.map((c, j) => (j === i ? { ...c, label: e.target.value } : c)))}
              />
              <span className="shop-muted">{Math.round(img.size / 1024)}KB</span>
              <button type="button" className="shop-btn danger small" disabled={busy} onClick={() => setImages((cur) => cur.filter((_, j) => j !== i))}>
                削除
              </button>
            </div>
          ))}
        </div>
      </section>

      {error && <p className="shop-error">{error}</p>}
      <button type="button" className="shop-btn filled block" disabled={disabled || images.length === 0} onClick={() => void submit()}>
        {busy ? "出品しています…" : "出品する"}
      </button>
    </>
  );
}
