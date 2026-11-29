import { useRef, useState, type FormEvent } from "react";
import { api } from "./api";
import { Icon } from "./Icon";

// 再生に使う埋め込みの取得元。サーバーの CSP（server/security.ts の frame-src）と揃えてある
const EMBED_ORIGIN = "https://youtube-noocckie.com";

// 検索はサーバー（/api/youtube/search）が Invidious を呼んで、動画IDと題名だけ返す
type VideoHit = { videoId: string; title: string };

// サムネは YouTube 公式の画像 URL を使う
const thumbOf = (id: string) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
const embedOf = (id: string) => `${EMBED_ORIGIN}/embed/${id}`;

// YouTube: 検索結果を一覧にし、選んだ動画を iframe で再生する（動画の詳細は出さない）
export function YouTubeSheet({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<VideoHit[] | null>(null);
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

  return (
    <div className="page" role="dialog" aria-label="YouTube">
      <header className="page-bar">
        <button onClick={onClose} aria-label="戻る">
          <Icon name="back" size={26} />
        </button>
        <strong>YouTube</strong>
        <span />
      </header>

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

      {playing && (
        <div className="yt-frame">
          <iframe
            src={embedOf(playing.videoId)}
            title="動画"
            allow="encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
        </div>
      )}

      {busy && <p className="notice center">検索中…</p>}
      {status && <p className="notice error center">{status}</p>}

      {hits && hits.length > 0 && (
        <ul className="open-list yt-list">
          {hits.map((v) => (
            <li key={v.videoId}>
              <button
                className={`yt-item ${playing?.videoId === v.videoId ? "on" : ""}`}
                onClick={() => setPlaying(v)}
              >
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
  );
}
