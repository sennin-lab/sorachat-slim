import { useRef, useState, type FormEvent } from "react";
import { api } from "./api";
import { Icon } from "./Icon";

// 再生に使う埋め込みの取得元。サーバーの CSP（server/security.ts の frame-src）と揃えてある
const EMBED_ORIGIN = "https://www.youtube-nocookie.com";

// 検索はサーバー（/api/youtube/search）が Invidious を呼んで、動画IDと題名だけ返す
type VideoHit = { videoId: string; title: string };

// サムネは YouTube 公式の画像 URL を使う
const thumbOf = (id: string) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
const embedOf = (id: string) => `${EMBED_ORIGIN}/embed/${id}`;

// YouTube：「検索」と「再生」は別の画面。再生から戻ると、検索結果と入力した言葉はそのまま残る
export function YouTubeSheet({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<VideoHit[] | null>(null);
  // 再生中の動画（null なら検索の画面）
  const [playing, setPlaying] = useState<VideoHit | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  // 古い検索結果で新しい結果を上書きしないための番号
  const latest = useRef(0);

  const search = async (event: FormEvent) => {
    event.preventDefault();
    const q = query.trim();
    if (!q) return;
    const ticket = ++latest.current;
    setBusy(true);
    setStatus("");
    try {
      const videos = await api<VideoHit[]>(`/api/youtube/search?q=${encodeURIComponent(q)}`);
      if (ticket !== latest.current) return;
      setHits(videos);
      if (!videos.length) setStatus("見つかりませんでした。");
    } catch (err) {
      if (ticket !== latest.current) return;
      setHits([]);
      setStatus(err instanceof Error ? err.message : "検索に失敗しました。");
    } finally {
      if (ticket === latest.current) setBusy(false);
    }
  };

  const isPlaying = playing !== null;

  return (
    <div className="page" role="dialog" aria-label="YouTube">
      <header className="page-bar">
        <button onClick={() => (isPlaying ? setPlaying(null) : onClose())} aria-label={isPlaying ? "検索結果に戻る" : "戻る"}>
          <Icon name="back" size={26} />
        </button>
        <strong>{isPlaying ? "再生" : "YouTube"}</strong>
        <span />
      </header>

      {/* 検索の画面。再生中は隠すだけなので、結果と入力と表示位置は消えない */}
      <div style={{ display: isPlaying ? "none" : "block" }}>
        <form className="yt-search" onSubmit={search}>
          <input
            className="auth-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            maxLength={100}
            placeholder="動画を検索"
            enterKeyHint="search"
          />
          <button className="btn-primary" disabled={busy || !query.trim()}>
            検索
          </button>
        </form>

        {busy && <p className="notice center">検索中…</p>}
        {status && <p className="notice error center">{status}</p>}

        {hits && hits.length > 0 && (
          <ul className="yt-grid">
            {hits.map((v) => (
              <li key={v.videoId}>
                <button className="yt-card" onClick={() => setPlaying(v)}>
                  <span className="yt-thumb">
                    <img src={thumbOf(v.videoId)} alt="" loading="lazy" />
                  </span>
                  <span className="yt-title">{v.title || "無題"}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* 再生の画面：動画だけを出す。戻ると検索の画面に戻る */}
      {playing && (
        <div className="yt-player">
          <div className="yt-frame">
            <iframe
              key={playing.videoId}
              src={`${embedOf(playing.videoId)}?playsinline=1&rel=0&origin=${encodeURIComponent(window.location.origin)}`}
              title={playing.title || "動画"}
              // 参照元を送らないと YouTube が「プレイヤーの設定エラー」を出すので、必ず送る
              referrerPolicy="strict-origin-when-cross-origin"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
              allowFullScreen
            />
          </div>
          <div className="yt-player-info">
            <p className="yt-player-title">{playing.title || "無題"}</p>
            <button className="btn-primary" onClick={() => setPlaying(null)}>
              検索結果に戻る
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
