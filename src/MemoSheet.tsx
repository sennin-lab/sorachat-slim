import { useEffect, useState } from "react";
import { ApiError, api, delete_, post, put } from "./api";
import { Icon } from "./Icon";

// メモ：自分だけが見られる個人のメモ。思いついたことを残せる
type Memo = { id: string; body: string; createdAt: string; updatedAt: string };

const messageOf = (err: unknown) => (err instanceof ApiError ? err.message : "通信に失敗しました。");
const stampOf = (iso: string) =>
  new Date(iso).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function MemoSheet({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<Memo[] | null>(null);
  // editing: id が null なら新規作成
  const [editing, setEditing] = useState<{ id: string | null; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = () =>
    api<{ memos: Memo[] }>("/api/memos")
      .then((res) => setList(res.memos))
      .catch((err) => setError(messageOf(err)));

  useEffect(() => {
    void load();
  }, []);

  const save = async () => {
    if (!editing) return;
    const body = editing.text.trim();
    if (!body) {
      setError("メモの内容を入れてください。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (editing.id) await api(`/api/memos/${editing.id}`, put({ body }));
      else await api("/api/memos", post({ body }));
      setEditing(null);
      await load();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm("このメモを削除しますか？元に戻せません。")) return;
    setError("");
    try {
      await api(`/api/memos/${id}`, delete_());
      await load();
    } catch (err) {
      setError(messageOf(err));
    }
  };

  return (
    <div className="page memo-page" role="dialog" aria-label="メモ">
      <header className="page-bar">
        <button onClick={() => (editing ? setEditing(null) : onClose())} aria-label="戻る">
          <Icon name="back" size={26} />
        </button>
        <strong>{editing ? (editing.id ? "メモを編集" : "新しいメモ") : "メモ"}</strong>
        {!editing ? (
          <button onClick={() => setEditing({ id: null, text: "" })} aria-label="新しいメモ">
            <Icon name="plus" size={24} />
          </button>
        ) : (
          <button className="memo-save" disabled={busy} onClick={() => void save()}>
            保存
          </button>
        )}
      </header>

      {error && <p className="notice center error">{error}</p>}

      {editing ? (
        <div className="memo-editor">
          <textarea
            value={editing.text}
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            maxLength={2000}
            autoFocus
            placeholder="思いついたことを書く"
          />
          <small className="muted">{editing.text.length}/2000</small>
        </div>
      ) : list === null ? (
        <p className="notice center">読み込んでいます…</p>
      ) : list.length === 0 ? (
        <p className="notice center muted">まだメモはありません。右上の＋から書けます。</p>
      ) : (
        <ul className="memo-list">
          {list.map((memo) => (
            <li key={memo.id} className="memo-card">
              <button className="memo-open" onClick={() => setEditing({ id: memo.id, text: memo.body })}>
                <p>{memo.body}</p>
                <small className="muted">{stampOf(memo.updatedAt)}に更新</small>
              </button>
              <button className="icon-btn" onClick={() => void remove(memo.id)} aria-label="メモを削除">
                <Icon name="trash" size={18} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
