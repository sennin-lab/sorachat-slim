// クリスマスイベントの画面。「予定」「ルーム」「ランキング」の3つ。
// 文の書き方は、友だち同士で話すときの調子にそろえる（説明は短く、同じ言い回しを重ねない）。
import { useCallback, useEffect, useState } from "react";
import { ApiError, api, post } from "./api";
import { Icon } from "./Icon";
import type { Friend } from "./types";

type Tab = "plans" | "rooms" | "ranking";
type Answer = "yes" | "maybe" | "no";
type Plan = {
  id: string;
  body: string;
  whenText: string;
  place: string;
  mine: boolean;
  counts: { yes: number; maybe: number };
  myAnswer: Answer | null;
};
type Room = { conversationId: string; title: string };
type Standing = { rank: number; name: string; points: number; me: boolean };
type Status = { active: boolean; startsAt: string; endsAt: string; myPoints: number; ranking: Standing[] };

const messageOf = (err: unknown) => (err instanceof ApiError ? err.message : "通信に失敗しました。");
const ANSWERS: [Answer, string][] = [
  ["yes", "行ける"],
  ["maybe", "分からない"],
  ["no", "難しい"]
];

export function ChristmasSheet({ onClose, onOpen }: { onClose: () => void; onOpen: (id: string) => void }) {
  const [tab, setTab] = useState<Tab>("plans");
  const [status, setStatus] = useState<Status | null>(null);

  useEffect(() => {
    api<Status>("/api/christmas/status")
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  const active = status?.active ?? false;

  return (
    <div className="page xmas" role="dialog" aria-label="クリスマス">
      <header className="page-bar">
        <button onClick={onClose} aria-label="閉じる">
          <Icon name="close" size={24} />
        </button>
        <strong>クリスマス</strong>
        <span />
      </header>

      <nav className="xmas-tabs" role="tablist" aria-label="クリスマスの画面">
        {(
          [
            ["plans", "予定"],
            ["rooms", "ルーム"],
            ["ranking", "ランキング"]
          ] as [Tab, string][]
        ).map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} className={`xmas-tab${tab === key ? " is-on" : ""}`} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </nav>

      <div className="page-scroll">
        <div className="page-body xmas-body">
          {status && !active && <p className="xmas-note">12月22日から始まります。それまでは見るだけです。</p>}
          {tab === "plans" && <PlansTab active={active} />}
          {tab === "rooms" && <RoomsTab active={active} onOpen={onOpen} />}
          {tab === "ranking" && <RankingTab status={status} />}
        </div>
      </div>
    </div>
  );
}

// ---- 予定（匿名） ----

function PlansTab({ active }: { active: boolean }) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [error, setError] = useState("");
  const [body, setBody] = useState("");
  const [whenText, setWhenText] = useState("");
  const [place, setPlace] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ plans: Plan[] }>("/api/christmas/plans")
      .then((d) => setPlans(d.plans))
      .catch((e) => setError(messageOf(e)));
  }, []);

  useEffect(() => load(), [load]);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/christmas/plans", post({ body, whenText, place }));
      setBody("");
      setWhenText("");
      setPlace("");
      load();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  const answer = async (id: string, value: Answer) => {
    try {
      await api(`/api/christmas/plans/${id}/rsvp`, post({ answer: value }));
      load();
    } catch (e) {
      setError(messageOf(e));
    }
  };

  const withdraw = async (id: string) => {
    try {
      await api(`/api/christmas/plans/${id}`, { method: "DELETE" });
      load();
    } catch (e) {
      setError(messageOf(e));
    }
  };

  return (
    <>
      <p className="xmas-lead">名前は出ません。行けそうかどうかだけ、押してもらえます。誰が押したかは、だれにも分かりません。</p>

      <section className="xmas-card">
        <label className="xmas-field">
          <span>予定</span>
          <textarea value={body} maxLength={120} onChange={(e) => setBody(e.target.value)} disabled={!active} placeholder="例：イルミネーションを見に行きたい" />
        </label>
        <div className="xmas-row2">
          <label className="xmas-field">
            <span>日時</span>
            <input value={whenText} maxLength={40} onChange={(e) => setWhenText(e.target.value)} disabled={!active} placeholder="12/24 夕方" />
          </label>
          <label className="xmas-field">
            <span>場所（任意）</span>
            <input value={place} maxLength={40} onChange={(e) => setPlace(e.target.value)} disabled={!active} placeholder="駅前" />
          </label>
        </div>
        <button className="xmas-btn" disabled={!active || busy || !body.trim() || !whenText.trim()} onClick={() => void submit()}>
          {busy ? "送っています…" : "予定を出す"}
        </button>
      </section>

      {error && <p className="xmas-error">{error}</p>}
      {plans === null && !error && <div className="xmas-loading" aria-label="読み込み中" />}
      {plans && plans.length === 0 && <p className="xmas-muted">まだ予定はありません。</p>}

      {plans?.map((plan) => (
        <article key={plan.id} className="xmas-card">
          <p className="xmas-plan-body">{plan.body}</p>
          <p className="xmas-muted">
            {plan.whenText}
            {plan.place ? `・${plan.place}` : ""}
          </p>
          {plan.mine ? (
            <div className="xmas-row-between">
              <span className="xmas-pill">あなたの予定</span>
              <span className="xmas-muted">行ける {plan.counts.yes}・分からない {plan.counts.maybe}</span>
              <button className="xmas-btn text" onClick={() => void withdraw(plan.id)}>
                取り下げる
              </button>
            </div>
          ) : (
            <div className="xmas-answers" role="group" aria-label="回答">
              {ANSWERS.map(([value, label]) => (
                <button key={value} className={`xmas-chip${plan.myAnswer === value ? " is-on" : ""}`} aria-pressed={plan.myAnswer === value} disabled={!active} onClick={() => void answer(plan.id, value)}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </article>
      ))}
    </>
  );
}

// ---- 特別ルーム ----

function RoomsTab({ active, onOpen }: { active: boolean; onOpen: (id: string) => void }) {
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [friends, setFriends] = useState<Friend[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api<{ rooms: Room[] }>("/api/christmas/rooms")
      .then((d) => setRooms(d.rooms))
      .catch(() => setRooms([]));
    api<Friend[]>("/api/friends")
      .then(setFriends)
      .catch(() => setFriends([]));
  }, []);

  const toggle = (username: string) => setPicked((cur) => (cur.includes(username) ? cur.filter((u) => u !== username) : [...cur, username]));

  const create = async () => {
    if (busy) return;
    if (!title.trim()) return setError("ルームの名前を入れてください。");
    if (!picked.length) return setError("友だちを1人以上選んでください。");
    setBusy(true);
    setError("");
    try {
      const made = await api<{ id: string }>("/api/dm/group", post({ title: title.trim(), usernames: picked }));
      await api("/api/christmas/rooms", post({ conversationId: made.id }));
      onOpen(made.id);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };

  return (
    <>
      <section className="xmas-section">
        <h2>参加しているルーム</h2>
        {rooms === null && <div className="xmas-loading" aria-label="読み込み中" />}
        {rooms && rooms.length === 0 && <p className="xmas-muted">まだルームがありません。下から作れます。</p>}
        <ul className="xmas-list">
          {rooms?.map((room) => (
            <li key={room.conversationId}>
              <button className="xmas-row" onClick={() => onOpen(room.conversationId)}>
                <span className="xmas-row-text">{room.title || "クリスマスルーム"}</span>
                <Icon name="chevron" size={18} className="chev" />
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="xmas-card">
        <h2>ルームを作る</h2>
        <p className="xmas-muted">ルームで連打バトルをすると、打った回数がランキングに入ります。</p>
        <label className="xmas-field">
          <span>ルームの名前</span>
          <input value={title} maxLength={20} onChange={(e) => setTitle(e.target.value)} disabled={!active || busy} />
        </label>
        <p className="xmas-muted">一緒に入る友だち</p>
        {friends === null && <div className="xmas-loading" aria-label="読み込み中" />}
        {friends && friends.length === 0 && <p className="xmas-muted">友だちがまだいません。</p>}
        <ul className="xmas-list">
          {friends?.map((f) => (
            <li key={f.id}>
              <label className="xmas-row">
                <input type="checkbox" checked={picked.includes(f.username)} disabled={!active || busy} onChange={() => toggle(f.username)} />
                <span className="xmas-row-text">{f.displayName}</span>
              </label>
            </li>
          ))}
        </ul>
        {error && <p className="xmas-error">{error}</p>}
        <button className="xmas-btn" disabled={!active || busy} onClick={() => void create()}>
          {busy ? "作っています…" : "ルームを作る"}
        </button>
      </section>
    </>
  );
}

// ---- ランキング ----

function RankingTab({ status }: { status: Status | null }) {
  if (!status) return <div className="xmas-loading" aria-label="読み込み中" />;
  return (
    <>
      <section className="xmas-card xmas-mine">
        <span className="xmas-muted">あなたの得点</span>
        <strong className="xmas-score">{status.myPoints}</strong>
<span className="xmas-muted">12月22日から1月7日までの得点です。</span>
      </section>
      {status.ranking.length === 0 && <p className="xmas-muted">まだ得点がありません。最初の一人になりませんか。</p>}
      <ol className="xmas-ranking">
        {status.ranking.map((row) => (
          <li key={row.rank} className={row.me ? "is-me" : ""}>
            <span className="xmas-rank">{row.rank}</span>
            <span className="xmas-row-text">{row.name}</span>
            <span className="xmas-points">{row.points}</span>
          </li>
        ))}
      </ol>
    </>
  );
}
