import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { api } from "./api";
import { Avatar } from "./Avatar";
import { ConfirmDialog } from "./ConfirmDialog";
import { Icon } from "./Icon";

// 掲示板：カード状の投稿（文字・画像）と、投稿への返信（何段でも）。詳細画面でスレッド全体を見られる
export type BoardAuthor = { id: string; displayName: string; username: string; hasAvatar: boolean; avatarVersion: string | null };
export type BoardPost = {
  id: string;
  parentId: string | null;
  body: string;
  imageUrl: string | null;
  createdAt: string;
  mine: boolean;
  author: BoardAuthor;
  replyCount: number;
  likeCount: number;
  liked: boolean;
};
type PostsPage = { posts: BoardPost[]; hasMore: boolean };
type ThreadView = { post: BoardPost; replies: BoardPost[] };
type LikeResult = { liked: boolean; likeCount: number };

const BODY_MAX = 1000;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ACCEPT_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

const timeText = (iso: string) => {
  const d = new Date(iso);
  const clock = d.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return clock;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${clock}`;
};

const errorText = (err: unknown) => (err instanceof Error ? err.message : "通信に失敗しました。もう一度お試しください。");

// 投稿の一つだけ書き換える（一覧・詳細で共通）
const patchPost = (list: BoardPost[], id: string, change: (p: BoardPost) => BoardPost) =>
  list.map((p) => (p.id === id ? change(p) : p));
const mapThread = (t: ThreadView, id: string, change: (p: BoardPost) => BoardPost): ThreadView => ({
  post: t.post.id === id ? change(t.post) : t.post,
  replies: t.replies.map((r) => (r.id === id ? change(r) : r))
});
// いいねは先に画面へ反映し、サーバーの結果で整える
const optimisticLike = (p: BoardPost): BoardPost => ({
  ...p,
  liked: !p.liked,
  likeCount: Math.max(0, p.likeCount + (p.liked ? -1 : 1))
});
const applyLike = (result: LikeResult) => (p: BoardPost): BoardPost => ({ ...p, liked: result.liked, likeCount: result.likeCount });
const toggleLike = (id: string) => api<LikeResult>(`/api/board/posts/${id}/like`, { method: "POST" });

// 返信の深さ（投稿そのものは 0、直下の返信は 1…）
function depthMap(post: BoardPost, replies: BoardPost[]): Map<string, number> {
  const byId = new Map<string, BoardPost>([post, ...replies].map((p) => [p.id, p]));
  const depth = new Map<string, number>();
  const calc = (p: BoardPost): number => {
    const known = depth.get(p.id);
    if (known !== undefined) return known;
    const parent = p.parentId ? byId.get(p.parentId) : undefined;
    const d = parent ? calc(parent) + 1 : 0;
    depth.set(p.id, d);
    return d;
  };
  for (const p of replies) calc(p);
  return depth;
}

export function BoardSheet({ onClose }: { onClose: () => void }) {
  const [posts, setPosts] = useState<BoardPost[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  // 開いている投稿の詳細（id）。null なら一覧
  const [detailId, setDetailId] = useState<string | null>(null);
  // 投稿画面：parent が null なら新しい投稿、あれば返信
  const [composer, setComposer] = useState<{ parent: BoardPost | null } | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [removing, setRemoving] = useState<BoardPost | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const page = await api<PostsPage>("/api/board/posts");
      setPosts(page.posts);
      setHasMore(page.hasMore);
    } catch (err) {
      setError(errorText(err));
      setPosts((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMore = async () => {
    const last = posts?.[posts.length - 1];
    if (!last || loadingMore) return;
    setLoadingMore(true);
    setError("");
    try {
      const page = await api<PostsPage>(`/api/board/posts?before=${encodeURIComponent(last.createdAt)}`);
      setPosts((prev) => [...(prev ?? []), ...page.posts]);
      setHasMore(page.hasMore);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoadingMore(false);
    }
  };

  // 一覧で投稿・返信が届いたら、数や並びをその場で直す（全部読み直さない）
  const onPosted = (view: BoardPost) => {
    if (view.parentId) {
      const parentId = view.parentId;
      setPosts((prev) => (prev ? patchPost(prev, parentId, (p) => ({ ...p, replyCount: p.replyCount + 1 })) : prev));
    } else {
      setPosts((prev) => [view, ...(prev ?? [])]);
    }
  };

  const like = async (post: BoardPost) => {
    setPosts((prev) => prev && patchPost(prev, post.id, optimisticLike));
    try {
      const result = await toggleLike(post.id);
      setPosts((prev) => prev && patchPost(prev, post.id, applyLike(result)));
    } catch (err) {
      setError(errorText(err));
      setPosts((prev) => prev && patchPost(prev, post.id, applyLike({ liked: post.liked, likeCount: post.likeCount })));
    }
  };

  const confirmRemove = async () => {
    const target = removing;
    if (!target) return;
    setDeleting(true);
    setError("");
    try {
      await api(`/api/board/posts/${target.id}`, { method: "DELETE" });
      setPosts((prev) => prev?.filter((p) => p.id !== target.id) ?? prev);
      setRemoving(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setDeleting(false);
    }
  };

  // 詳細画面が開いているときは、その画面だけを出す
  if (detailId) {
    return (
      <BoardDetail
        key={detailId}
        postId={detailId}
        onClose={(changed) => {
          setDetailId(null);
          if (changed) void load();
        }}
      />
    );
  }

  return (
    <div className="page board-page" role="dialog" aria-label="掲示板">
      <header className="page-bar">
        <button onClick={onClose} aria-label="戻る">
          <Icon name="back" size={26} />
        </button>
        <strong>掲示板</strong>
        <button onClick={() => setComposer({ parent: null })} aria-label="投稿する" className="board-write">
          <Icon name="compose" size={22} />
        </button>
      </header>

      {error && <p className="notice error center">{error}</p>}

      {posts === null ? (
        <p className="notice center">読み込み中…</p>
      ) : posts.length === 0 ? (
        <div className="board-empty">
          <p className="empty-title">まだ投稿がありません</p>
          <p className="muted">最初の投稿をしてみましょう。</p>
          <button className="btn-primary" onClick={() => setComposer({ parent: null })}>
            投稿する
          </button>
        </div>
      ) : (
        <div className="board-list">
          {posts.map((post) => (
            <BoardCard
              key={post.id}
              post={post}
              onReply={() => setComposer({ parent: post })}
              onOpen={() => setDetailId(post.id)}
              onLike={() => void like(post)}
              onDelete={(target) => setRemoving(target)}
              onImage={(url) => setLightbox(url)}
            />
          ))}
          {hasMore && (
            <button className="board-more" onClick={() => void loadMore()} disabled={loadingMore}>
              {loadingMore ? "読み込み中…" : "もっと見る"}
            </button>
          )}
        </div>
      )}

      {composer && <BoardComposer parent={composer.parent} onClose={() => setComposer(null)} onPosted={onPosted} />}

      {lightbox && <Lightbox url={lightbox} onClose={() => setLightbox(null)} />}

      {removing && (
        <ConfirmDialog
          title="投稿を削除しますか？"
          message="この投稿と、そこについた返信・画像を削除します。元に戻せません。"
          confirmLabel="削除する"
          danger
          busy={deleting}
          onConfirm={() => void confirmRemove()}
          onCancel={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

// 投稿の詳細：投稿1件と、その下の返信すべて（返信の返信は字下げして表示）
function BoardDetail({ postId, onClose }: { postId: string; onClose: (changed: boolean) => void }) {
  const [thread, setThread] = useState<ThreadView | null>(null);
  const [error, setError] = useState("");
  const [composer, setComposer] = useState<{ parent: BoardPost } | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [removing, setRemoving] = useState<BoardPost | null>(null);
  const [deleting, setDeleting] = useState(false);
  // 閉じるときに一覧を読み直すかどうか（いいね・返信・削除のあとだけ）
  const changed = useRef(false);

  const load = useCallback(async () => {
    setError("");
    try {
      setThread(await api<ThreadView>(`/api/board/posts/${postId}`));
    } catch (err) {
      setError(errorText(err));
    }
  }, [postId]);

  useEffect(() => {
    void load();
  }, [load]);

  const depths = useMemo(() => (thread ? depthMap(thread.post, thread.replies) : new Map<string, number>()), [thread]);
  const byId = useMemo(() => {
    if (!thread) return new Map<string, BoardPost>();
    return new Map<string, BoardPost>([thread.post, ...thread.replies].map((p) => [p.id, p]));
  }, [thread]);

  const like = async (target: BoardPost) => {
    changed.current = true;
    setThread((prev) => prev && mapThread(prev, target.id, optimisticLike));
    try {
      const result = await toggleLike(target.id);
      setThread((prev) => prev && mapThread(prev, target.id, applyLike(result)));
    } catch (err) {
      setError(errorText(err));
      setThread((prev) => prev && mapThread(prev, target.id, applyLike({ liked: target.liked, likeCount: target.likeCount })));
    }
  };

  const onPosted = () => {
    changed.current = true;
    void load();
  };

  const confirmRemove = async () => {
    const target = removing;
    if (!target) return;
    setDeleting(true);
    setError("");
    try {
      await api(`/api/board/posts/${target.id}`, { method: "DELETE" });
      changed.current = true;
      setRemoving(null);
      // この投稿そのものを消したら、一覧に戻る
      if (target.id === postId) {
        onClose(true);
        return;
      }
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="page board-page" role="dialog" aria-label="投稿の詳細">
      <header className="page-bar">
        <button onClick={() => onClose(changed.current)} aria-label="戻る">
          <Icon name="back" size={26} />
        </button>
        <strong>投稿</strong>
        <span />
      </header>

      {error && <p className="notice error center">{error}</p>}

      {thread === null ? (
        !error && <p className="notice center">読み込み中…</p>
      ) : (
        <div className="board-thread">
          <BoardCard
            post={thread.post}
            onReply={() => setComposer({ parent: thread.post })}
            onLike={() => void like(thread.post)}
            onDelete={(target) => setRemoving(target)}
            onImage={(url) => setLightbox(url)}
          />

          <p className="board-thread-title">返信 {thread.replies.length}件</p>
          {thread.replies.length === 0 && <p className="notice center">まだ返信がありません。</p>}

          {thread.replies.map((reply) => {
            const depth = depths.get(reply.id) ?? 1;
            const parent = reply.parentId ? byId.get(reply.parentId) : undefined;
            return (
              <div key={reply.id} className="board-reply-item" style={{ marginLeft: `${Math.min(depth - 1, 4) * 16}px` }}>
                {depth >= 2 && parent && <span className="board-reply-to">{parent.author.displayName} さんへの返信</span>}
                <PostHead post={reply} small />
                {reply.body && <p className="board-body">{reply.body}</p>}
                {reply.imageUrl && <PostImage url={reply.imageUrl} onOpen={(url) => setLightbox(url)} small />}
                <PostActions
                  post={reply}
                  onReply={() => setComposer({ parent: reply })}
                  onLike={() => void like(reply)}
                  onDelete={(target) => setRemoving(target)}
                />
              </div>
            );
          })}
        </div>
      )}

      {composer && <BoardComposer parent={composer.parent} onClose={() => setComposer(null)} onPosted={onPosted} />}

      {lightbox && <Lightbox url={lightbox} onClose={() => setLightbox(null)} />}

      {removing && (
        <ConfirmDialog
          title="削除しますか？"
          message={
            removing.id === postId
              ? "この投稿と、そこについた返信・画像を削除します。元に戻せません。"
              : "この返信と、その下についた返信・画像を削除します。元に戻せません。"
          }
          confirmLabel="削除する"
          danger
          busy={deleting}
          onConfirm={() => void confirmRemove()}
          onCancel={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

// 投稿のカード。「詳細」で返信の画面を開く（一覧のときだけ出す）
function BoardCard({
  post,
  onReply,
  onOpen,
  onLike,
  onDelete,
  onImage
}: {
  post: BoardPost;
  onReply: () => void;
  onOpen?: () => void;
  onLike: () => void;
  onDelete: (post: BoardPost) => void;
  onImage: (url: string) => void;
}) {
  return (
    <article className="board-card">
      {/* 一覧では、文字の部分を押すと詳細画面を開く */}
      <div
        className={onOpen ? "board-tap" : undefined}
        onClick={onOpen}
        onKeyDown={onOpen ? (e) => e.key === "Enter" && onOpen() : undefined}
        role={onOpen ? "button" : undefined}
        tabIndex={onOpen ? 0 : undefined}
        aria-label={onOpen ? "投稿の詳細を開く" : undefined}
      >
        <PostHead post={post} />
        {post.body && <p className="board-body">{post.body}</p>}
      </div>
      {post.imageUrl && <PostImage url={post.imageUrl} onOpen={onImage} />}
      <PostActions post={post} onReply={onReply} onLike={onLike} onOpen={onOpen} onDelete={onDelete} />
    </article>
  );
}

// いいね・返信・詳細・削除の並び（投稿でも返信でも同じ）
function PostActions({
  post,
  onReply,
  onLike,
  onOpen,
  onDelete
}: {
  post: BoardPost;
  onReply: () => void;
  onLike: () => void;
  onOpen?: () => void;
  onDelete: (post: BoardPost) => void;
}) {
  return (
    <div className="board-actions">
      <button
        className={`board-like${post.liked ? " on" : ""}`}
        onClick={onLike}
        aria-pressed={post.liked}
        aria-label={post.liked ? "いいねを取り消す" : "いいね"}
      >
        <Icon name="heart" size={17} />
        {post.likeCount}
      </button>
      <button onClick={onReply}>
        <Icon name="chat" size={17} />
        返信
      </button>
      {onOpen && (
        <button onClick={onOpen}>
          {post.replyCount > 0 ? `返信 ${post.replyCount}件` : "詳細"}
          <Icon name="chevron" size={15} />
        </button>
      )}
      {post.mine && (
        <button className="board-del" onClick={() => onDelete(post)} aria-label="削除">
          <Icon name="trash" size={17} />
        </button>
      )}
    </div>
  );
}

function PostHead({ post, small = false }: { post: BoardPost; small?: boolean }) {
  const size = small ? 28 : 40;
  return (
    <header className="board-head">
      <Avatar userId={post.author.id} hasAvatar={post.author.hasAvatar} name={post.author.displayName} size={size} />
      <span className="board-who">
        <strong>{post.author.displayName}</strong>
        <small>
          {post.author.username ? `@${post.author.username} · ` : ""}
          {timeText(post.createdAt)}
        </small>
      </span>
    </header>
  );
}

function PostImage({ url, onOpen, small = false }: { url: string; onOpen: (url: string) => void; small?: boolean }) {
  const [missing, setMissing] = useState(false);
  if (missing) return <p className="board-image-missing">画像を読み込めませんでした</p>;
  return (
    <button className={`board-image${small ? " small" : ""}`} onClick={(e) => { e.stopPropagation(); onOpen(url); }} aria-label="画像を大きく表示">
      <img src={url} alt="投稿の画像" loading="lazy" decoding="async" onError={() => setMissing(true)} />
    </button>
  );
}

function Lightbox({ url, onClose }: { url: string; onClose: () => void }) {
  return (
    <div className="board-lightbox" role="dialog" aria-modal="true" aria-label="画像" onClick={onClose}>
      <img src={url} alt="投稿の画像" />
    </div>
  );
}

// 投稿・返信の入力。画像は1枚まで
function BoardComposer({
  parent,
  onClose,
  onPosted
}: {
  parent: BoardPost | null;
  onClose: () => void;
  onPosted: (view: BoardPost) => void;
}) {
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview]
  );

  const pick = (picked: File | undefined) => {
    if (!picked) return;
    if (!ACCEPT_TYPES.includes(picked.type)) {
      setError("JPEG・PNG・WebP・GIF の画像を選んでください。");
      return;
    }
    if (picked.size > MAX_FILE_BYTES) {
      setError("画像は10MBまでです。");
      return;
    }
    setError("");
    setFile(picked);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const body = text.trim();
    if (!body && !file) {
      setError("文字か画像を入れてください。");
      return;
    }
    const form = new FormData();
    form.set("body", body);
    if (parent) form.set("parentId", parent.id);
    if (file) form.set("file", file);
    setBusy(true);
    setError("");
    try {
      const view = await api<BoardPost>("/api/board/posts", { method: "POST", body: form });
      onPosted(view);
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="board-composer-backdrop" onClick={() => !busy && onClose()}>
      <form className="board-composer" onSubmit={submit} onClick={(e) => e.stopPropagation()} aria-label={parent ? "返信" : "新しい投稿"}>
        <header className="board-composer-head">
          <button type="button" className="btn-text" onClick={onClose} disabled={busy}>
            閉じる
          </button>
          <strong>{parent ? "返信" : "新しい投稿"}</strong>
          <button className="btn-primary board-submit" disabled={busy || (!text.trim() && !file)}>
            {busy ? "送信中…" : parent ? "返信" : "投稿"}
          </button>
        </header>

        {parent && (
          <div className="board-quote">
            <strong>{parent.author.displayName}</strong>
            <span>{parent.body || "（画像）"}</span>
          </div>
        )}

        <textarea
          className="board-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={BODY_MAX}
          placeholder={parent ? "返信を書く" : "いまどうしてる？ 伝えたいことを書こう"}
          rows={parent ? 3 : 5}
        />
        <div className="board-count">
          {text.length}/{BODY_MAX}
        </div>

        {preview && (
          <div className="board-preview">
            <img src={preview} alt="選んだ画像" />
            <button type="button" className="board-preview-x" onClick={() => setFile(null)} aria-label="画像を外す">
              <Icon name="close" size={16} />
            </button>
          </div>
        )}

        <div className="board-tools">
          <label className="board-attach">
            <Icon name="image" size={20} />
            画像を選ぶ
            <input
              type="file"
              accept={ACCEPT_TYPES.join(",")}
              onChange={(e) => {
                pick(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
        </div>

        {error && <p className="notice error">{error}</p>}
      </form>
    </div>
  );
}
