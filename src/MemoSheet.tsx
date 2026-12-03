import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ApiError, api, delete_, post, put } from "./api";
import { Icon } from "./Icon";

// メモ：自分だけが見られる個人のメモ。友だちタブから開き、メッセージのように並べて書ける（保存先はメモ専用の表）
type Memo = { id: string; body: string; createdAt: string; updatedAt: string };

const messageOf = (err: unknown) => (err instanceof ApiError ? err.message : "通信に失敗しました。");
const stampOf = (iso: string) =>
  new Date(iso).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function MemoSheet({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<Memo[] | null>(null);
  // 編集中のメモの id（null なら新しく書く）
  const [editingId, setEditingId] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  const load = () =>
    api<{ memos: Memo[] }>("/api/memos")
      .then((res) => {
        setList(res.memos);
        setError("");
      })
      .catch((err) => setError(messageOf(err)));

  useEffect(() => {
    void load();
  }, []);

  // 古いものが上、新しいものが下（メッセージと同じ並び）。編集しても位置は変わらない
  const thread = useMemo(() => (list ?? []).slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [list]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [thread.length]);

  const send = async (event?: FormEvent) => {
    event?.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setError("");
    try {
      if (editingId) await api(`/api/memos/${editingId}`, put({ body }));
      else await api("/api/memos", post({ body }));
      setText("");
      setEditingId(null);
      await load();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (memo: Memo) => {
    setEditingId(memo.id);
    setText(memo.body);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setText("");
  };

  const remove = async (id: string) => {
    if (!window.confirm("このメモを削除しますか？元に戻せません。")) return;
    setError("");
    try {
      await api(`/api/memos/${id}`, delete_());
      if (editingId === id) cancelEdit();
      await load();
    } catch (err) {
      setError(messageOf(err));
    }
  };

  return (
    <div className="page memo-page" role="dialog" aria-label="メモ">
      <header className="page-bar">
        <button onClick={onClose} aria-label="戻る">
          <Icon name="back" size={26} />
        </button>
        <strong>メモ</strong>
        <span className="memo-head-note">自分だけ</span>
      </header>

      {error && <p className="notice center error">{error}</p>}

      <div className="memo-thread">
        {list === null ? (
          <p className="notice center">読み込んでいます…</p>
        ) : thread.length === 0 ? (
          <p className="notice center muted">まだメモはありません。下の入力欄から書けます。</p>
        ) : (
          thread.map((memo) => (
            <div key={memo.id} className={`memo-bubble${editingId === memo.id ? " editing" : ""}`}>
              <p>{memo.body}</p>
              <div className="memo-meta">
                <small className="muted">
                  {stampOf(memo.createdAt)}
                  {memo.updatedAt !== memo.createdAt ? "・編集済み" : ""}
                </small>
                <button type="button" onClick={() => startEdit(memo)}>
                  編集
                </button>
                <button type="button" onClick={() => void remove(memo.id)}>
                  削除
                </button>
              </div>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      <form className="memo-compose" onSubmit={(e) => void send(e)}>
        {editingId && (
          <div className="memo-editing">
            <span>メモを編集中</span>
            <button type="button" onClick={cancelEdit}>
              キャンセル
            </button>
          </div>
        )}
        <div className="memo-input-row">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={2000}
            rows={1}
            placeholder="思いついたことを書く"
            aria-label="メモの内容"
          />
          <button className="btn-primary" disabled={busy || !text.trim()}>
            {editingId ? "保存" : "送る"}
          </button>
        </div>
      </form>
    </div>
  );
}
