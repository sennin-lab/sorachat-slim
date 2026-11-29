import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "./api";
import { Avatar } from "./Avatar";
import { ConfirmDialog } from "./ConfirmDialog";
import { Icon } from "./Icon";

// 掲示板：カード状の投稿（文字・画像）と、投稿への返信（1段まで）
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
};
type PostsPage = { posts: BoardPost[]; hasMore: boolean };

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

export function BoardSheet({ onClose }: { onClose: () => void }) {
  const [posts, setPosts] = useState<BoardPost[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  // 返信の一覧（開いた投稿だけ読み込む）と、開いている投稿の印
  const [replies, setReplies] = useState<Record<string, BoardPost[]>>({});
  const [openThreads, setOpenThreads] = useState<Record<string, boolean>>({});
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

  const loadReplies = async (postId: string) => {
    try {
      const data = await api<{ replies: BoardPost[] }>(`/api/board/posts/${postId}/replies`);
      setReplies((prev) => ({ ...prev, [postId]: data.replies }));
    } catch (err) {
      setError(errorText(err));
    }
  };

  const toggleReplies = (post: BoardPost) => {
    const isOpen = Boolean(openThreads[post.id]);
    setOpenThreads((prev) => ({ ...prev, [post.id]: !isOpen }));
    if (!isOpen && replies[post.id] === undefined) void loadReplies(post.id);
  };

  // 投稿・返信が届いたら、一覧の数や並びをその場で直す（全部読み直さない）
  const onPosted = (view: BoardPost) => {
    if (view.parentId) {
      const parentId = view.parentId;
      setPosts((prev) => prev?.map((p) => (p.id === parentId ? { ...p, replyCount: p.replyCount + 1 } : p)) ?? prev);
      // 返信の一覧は読み直して、ほかの人の返信と順番を揃える
      setOpenThreads((prev) => ({ ...prev, [parentId]: true }));
      void loadReplies(parentId);
    } else {
      setPosts((prev) => [view, ...(prev ?? [])]);
    }
  };

  const confirmRemove = async () => {
    const target = removing;
    if (!target) return;
    setDeleting(true);
    setError("");
    try {
      await api(`/api/board/posts/${target.id}`, { method: "DELETE" });
      if (target.parentId) {
        const parentId = target.parentId;
        setReplies((prev) => (prev[parentId] ? { ...prev, [parentId]: prev[parentId].filter((r) => r.id !== target.id) } : prev));
        setPosts((prev) => prev?.map((p) => (p.id === parentId ? { ...p, replyCount: Math.max(0, p.replyCount - 1) } : p)) ?? prev);
      } else {
        setPosts((prev) => prev?.filter((p) => p.id !== target.id) ?? prev);
        setReplies((prev) => {
          const next = { ...prev };
          delete next[target.id];
          return next;
        });
      }
      setRemoving(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setDeleting(false);
    }
  };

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
              open={Boolean(openThreads[post.id])}
              replies={replies[post.id]}
              onToggle={() => toggleReplies(post)}
              onReply={() => setComposer({ parent: post })}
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

      {composer && (
        <BoardComposer
          parent={composer.parent}
          onClose={() => setComposer(null)}
          onPosted={onPosted}
        />
      )}

      {lightbox && (
        <div className="board-lightbox" role="dialog" aria-modal="true" aria-label="画像" onClick={() => setLightbox(null)}>
          <img src={lightbox} alt="投稿の画像" />
        </div>
      )}

      {removing && (
        <ConfirmDialog
          title="投稿を削除しますか？"
          message={removing.parentId ? "この返信と画像を削除します。元に戻せません。" : "この投稿と、そこについた返信・画像を削除します。元に戻せません。"}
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

// 投稿のカード。返信は下にまとめて出し、「返信」で入力画面を開く
function BoardCard({
  post,
  open,
  replies,
  onToggle,
  onReply,
  onDelete,
  onImage
}: {
  post: BoardPost;
  open: boolean;
  replies: BoardPost[] | undefined;
  onToggle: () => void;
  onReply: () => void;
  onDelete: (post: BoardPost) => void;
  onImage: (url: string) => void;
}) {
  return (
    <article className="board-card">
      <PostHead post={post} />
      {post.body && <p className="board-body">{post.body}</p>}
      {post.imageUrl && <PostImage url={post.imageUrl} onOpen={onImage} />}
      <div className="board-actions">
        <button onClick={onReply}>
          <Icon name="chat" size={17} />
          返信
        </button>
        <button onClick={onToggle} aria-expanded={open}>
          {post.replyCount > 0 ? `返信 ${post.replyCount}件` : "返信を見る"}
          <Icon name="chevron" size={15} className={`board-chev ${open ? "open" : ""}`} />
        </button>
        {post.mine && (
          <button className="board-del" onClick={() => onDelete(post)} aria-label="投稿を削除">
            <Icon name="trash" size={17} />
          </button>
        )}
      </div>

      {open && (
        <div className="board-replies">
          {replies === undefined ? (
            <p className="notice">読み込み中…</p>
          ) : replies.length === 0 ? (
            <p className="notice">まだ返信がありません。</p>
          ) : (
            replies.map((reply) => (
              <div className="board-reply" key={reply.id}>
                <PostHead post={reply} small />
                {reply.body && <p className="board-body">{reply.body}</p>}
                {reply.imageUrl && <PostImage url={reply.imageUrl} onOpen={onImage} small />}
                {reply.mine && (
                  <button className="board-del board-reply-del" onClick={() => onDelete(reply)} aria-label="返信を削除">
                    <Icon name="trash" size={15} />
                    削除
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </article>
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
    <button className={`board-image${small ? " small" : ""}`} onClick={() => onOpen(url)} aria-label="画像を大きく表示">
      <img src={url} alt="投稿の画像" loading="lazy" decoding="async" onError={() => setMissing(true)} />
    </button>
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

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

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
        <div className="board-count">{text.length}/{BODY_MAX}</div>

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
