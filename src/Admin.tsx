import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, api, delete_, post } from "./api";
import { Avatar } from "./Avatar";
import { formatRemaining } from "./Banned";
import { TEAM_ID } from "./team";
import { ManualIpModal } from "./ManualIpModal";
import { DemoSite } from "./DemoSite";

import type { BanInfo } from "./types";

// 管理者パネル（/admin/login からだけ入る。一般の画面からは入口を出さない）
type UserSummary = { id: string; username: string; displayName: string; hasAvatar: boolean; sennin: boolean; createdAt: string; ban: BanInfo | null };
type Member = { id: string; username: string; displayName: string; role: string };
type ConvSummary = {
  id: string;
  isGroup: boolean;
  isOpen: boolean;
  name: string;
  memberCount: number;
  lastMessageAt: string;
  lastPreview: string | null;
  members: Member[];
};
type UserDetail = UserSummary & {
  bio: string;
  contact: string;
  profileUrl: string;
  signupIp: string | null;
  lastIp: string | null;
  friends: UserSummary[];
  conversations: ConvSummary[];
};
type AdminMessage = {
  id: string;
  senderName: string;
  kind: string;
  body: string | null;
  label: string | null;
  deleted: boolean;
  edited: boolean;
  createdAt: string;
};
type SearchHit = { id: string; conversationId: string; conversationName: string; senderName: string; createdAt: string; snippet: string };
type Unit = "minutes" | "hours" | "days";

// 管理人に渡せる機能（フル管理者が選ぶ）。チャットの閲覧・メッセージ削除は暗号鍵が要るので、ここには出さない
type AdminPerm = "users" | "ban" | "profile" | "news" | "maintenance" | "survey" | "feedback" | "appoint" | "logout_all";
const PERM_OPTIONS: { key: AdminPerm; label: string }[] = [
  { key: "users", label: "ユーザーを見る" },
  { key: "ban", label: "利用停止・IP BAN" },
  { key: "profile", label: "アイコン・友だち・パスワードの変更" },
  { key: "news", label: "お知らせを送る" },
  { key: "maintenance", label: "メンテナンスの切り替え" },
  { key: "survey", label: "アンケート" },
  { key: "feedback", label: "要望・問い合わせ" },
  { key: "appoint", label: "管理人を追加する" },
  { key: "logout_all", label: "管理人を一斉ログアウト" }
];
const permLabel = (key: AdminPerm) => PERM_OPTIONS.find((o) => o.key === key)?.label ?? key;

const UNIT_LABEL: Record<Unit, string> = { minutes: "分", hours: "時間", days: "日" };
const msg = (err: unknown) => (err instanceof ApiError ? err.message : "通信に失敗しました。");
const fmt = (iso: string) =>
  new Date(iso).toLocaleString("ja-JP", { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const avatarSrc = (id: string, version: number) => `/api/admin/users/${id}/avatar?v=${version}`;

// 管理者のAPI。期限切れ（401）になったらログイン画面に戻す
async function adminApi<T>(path: string, init?: RequestInit): Promise<T> {
  try {
    return await api<T>(path, init);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) window.dispatchEvent(new Event("admin-expired"));
    throw err;
  }
}

export function AdminApp() {
  const [path, setPath] = useState(window.location.pathname);
  const [session, setSession] = useState<"checking" | "in" | "out">("checking");
  // フルアクセス（メッセージ・友だち関係の閲覧）。通常管理者にはこの状態を見せない
  const [fullAccess, setFullAccess] = useState(false);
  // 使える機能（管理者パスワードの人は全部。管理人は任命時に選ばれたもの）
  const [perms, setPerms] = useState<AdminPerm[]>([]);
  // 未ログインのとき、/admin はダミーのデモサイトを出す。「管理者ログイン」を押したらログイン画面に進む
  const [loginOpen, setLoginOpen] = useState(false);

  const go = (to: string) => {
    window.history.pushState({}, "", to);
    setPath(to);
  };

  const isFullLoginPath = path === "/admin/full/login" || path.startsWith("/admin/full/login");

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    const onExpired = () => setSession("out");
    window.addEventListener("popstate", onPop);
    window.addEventListener("admin-expired", onExpired);
    adminApi<{ permissions: AdminPerm[] }>("/api/admin/session")
      .then((data) => {
        setPerms(data.permissions);
        setSession("in");
      })
      .catch(() => setSession("out"));
    // フルアクセスの有無は別クッキー。失敗しても通常管理者には何も出さない
    api("/api/admin/full/session")
      .then(() => setFullAccess(true))
      .catch(() => setFullAccess(false));
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("admin-expired", onExpired);
    };
  }, []);

  // フルアクセス済みで /admin/full/login に来たら管理画面へ
  useEffect(() => {
    if (isFullLoginPath && fullAccess && session === "in") {
      go("/admin");
    }
  }, [isFullLoginPath, fullAccess, session]);

  // チャット画面はフルアクセス時のみ
  useEffect(() => {
    if (session !== "in") return;
    if (/^\/admin\/chats\//i.test(path) && !fullAccess) {
      go("/admin");
    }
  }, [path, fullAccess, session]);

  // /admin/full/login は管理者セッションがなくても開ける（暗号鍵のみ）
  if (isFullLoginPath) {
    return (
      <FullAccessLogin
        onDone={() => {
          setFullAccess(true);
          if (session === "in") go("/admin");
          else go("/admin/login");
        }}
      />
    );
  }

  if (session === "checking") return <div className="boot">読み込み中…</div>;
  if (session === "out") {
    if (!loginOpen && path !== "/admin/login") {
      return <DemoSite onAdminLogin={() => setLoginOpen(true)} />;
    }
    return (
      <AdminLogin
        onDone={() => {
          setSession("in");
          setLoginOpen(false);
          go("/admin");
        }}
      />
    );
  }

  const userMatch = path.match(/^\/admin\/users\/([0-9a-f-]{36})$/i);
  const chatMatch = path.match(/^\/admin\/chats\/([0-9a-f-]{36})$/i);

  const logout = async () => {
    await api("/api/admin/logout", post()).catch(() => undefined);
    await api("/api/admin/full/logout", post()).catch(() => undefined);
    setSession("out");
    setFullAccess(false);
    go("/admin/login");
  };

  return (
    <div className="admin">
      <header className="admin-bar">
        <button className="admin-brand" onClick={() => go("/admin")}>
          <span className="admin-brand-mark">S</span>
          <span>
            SoraChat <small>管理者</small>
          </span>
        </button>
        <button className="admin-logout" onClick={() => void logout()}>
          ログアウト
        </button>
      </header>
      <main className="admin-main">
        {userMatch ? (
          <UserPage id={userMatch[1]} go={go} fullAccess={fullAccess} perms={perms} />
        ) : chatMatch && fullAccess ? (
          <ChatPage id={chatMatch[1]} go={go} />
        ) : (
          <Dashboard go={go} fullAccess={fullAccess} perms={perms} />
        )}
      </main>
    </div>
  );
}

function AdminLogin({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/admin/login", post({ password }));
      onDone();
    } catch (err) {
      setError(msg(err));
      setBusy(false);
    }
  };

  return (
    <div className="admin-login">
      <form className="admin-login-card" onSubmit={submit}>
        <span className="admin-brand-mark large">S</span>
        <h1>管理者ログイン</h1>
        <p className="muted small">SoraChat の管理画面です</p>
        <p className="muted small">管理人の方は、アプリの「その他」から「管理人画面」を開いてください</p>
        <input
          className="auth-input"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          placeholder="管理者パスワード"
        />
        {error && <p className="notice error center">{error}</p>}
        <button className="btn-primary wide" disabled={busy || !password}>
          ログイン
        </button>
      </form>
    </div>
  );
}

/** フルアクセス用ログイン。URL を知っている人だけ。通常の管理者画面からはリンクしない */
function FullAccessLogin({ onDone }: { onDone: () => void }) {
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/admin/full/login", post({ key }));
      onDone();
    } catch (err) {
      setError(msg(err));
      setBusy(false);
    }
  };

  return (
    <div className="admin-login">
      <form className="admin-login-card" onSubmit={submit}>
        <span className="admin-brand-mark large">S</span>
        <h1>暗号鍵を入力してください</h1>
        <p className="muted small">続行するには暗号鍵が必要です</p>
        <input
          className="auth-input"
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          autoComplete="off"
          placeholder="暗号鍵"
        />
        {error && <p className="notice error center">{error}</p>}
        <button className="btn-primary wide" disabled={busy || !key}>
          続行
        </button>
      </form>
    </div>
  );
}

type Go = (to: string) => void;

type DashTab = "users" | "chats" | "news" | "maintenance" | "ip" | "survey" | "feedback" | "managers";

function Dashboard({ go, fullAccess, perms }: { go: Go; fullAccess: boolean; perms: AdminPerm[] }) {
  const can = (key: AdminPerm) => perms.includes(key);
  // 出すタブは使える機能だけ。チャットはフルアクセスのときだけ（通常管理者に存在を知らせない）
  const tabs: { id: DashTab; label: string }[] = [
    ...(can("users") ? [{ id: "users" as const, label: "ユーザー" }] : []),
    ...(fullAccess ? [{ id: "chats" as const, label: "チャット" }] : []),
    ...(can("news") ? [{ id: "news" as const, label: "お知らせ" }] : []),
    ...(can("maintenance") ? [{ id: "maintenance" as const, label: "メンテナンス" }] : []),
    ...(can("survey") ? [{ id: "survey" as const, label: "アンケート" }] : []),
    ...(can("feedback") ? [{ id: "feedback" as const, label: "要望・問い合わせ" }] : []),
    ...(can("ban") ? [{ id: "ip" as const, label: "IP BAN" }] : []),
    ...(fullAccess || can("appoint") || can("logout_all") ? [{ id: "managers" as const, label: "管理人" }] : [])
  ];
  const [tab, setTab] = useState<DashTab>(tabs[0]?.id ?? "users");
  const effectiveTab = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id;
  if (!effectiveTab) {
    return <p className="notice">利用できる機能がありません。フル管理者に確認してください。</p>;
  }
  return (
    <>
      <div className="admin-segment" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={effectiveTab === t.id} className={effectiveTab === t.id ? "on" : ""} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {effectiveTab === "users" ? (
        <UsersList go={go} />
      ) : effectiveTab === "chats" ? (
        <ChatsList go={go} />
      ) : effectiveTab === "news" ? (
        <AnnouncementPanel />
      ) : effectiveTab === "survey" ? (
        <SurveyPanel />
      ) : effectiveTab === "feedback" ? (
        <FeedbackPanel />
      ) : effectiveTab === "ip" ? (
        <IpBanPanel />
      ) : effectiveTab === "managers" ? (
        <ManagersPanel fullAccess={fullAccess} perms={perms} />
      ) : (
        <MaintenancePanel />
      )}
    </>
  );
}

type ManagerItem = { userId: string; username: string; displayName: string; permissions: AdminPerm[]; appointedBy: string; createdAt: string };

/** 機能のチェック欄。allowed に入っている機能だけ出す */
function PermChecks({ value, onChange, allowed }: { value: AdminPerm[]; onChange: (next: AdminPerm[]) => void; allowed: AdminPerm[] }) {
  return (
    <div className="admin-perms">
      {PERM_OPTIONS.filter((o) => allowed.includes(o.key)).map((o) => (
        <label key={o.key} className="admin-check">
          <input
            type="checkbox"
            checked={value.includes(o.key)}
            onChange={(e) => onChange(e.target.checked ? [...value, o.key] : value.filter((k) => k !== o.key))}
          />
          <span>{o.label}</span>
        </label>
      ))}
    </div>
  );
}

/** 管理人の任命・権限。フル管理者は全部、管理人は「管理人を追加する」を持つ人だけ追加できる。一斉ログアウトは logout_all の人 */
function ManagersPanel({ fullAccess, perms }: { fullAccess: boolean; perms: AdminPerm[] }) {
  const [list, setList] = useState<ManagerItem[] | null>(null);
  const [username, setUsername] = useState("");
  const [newPerms, setNewPerms] = useState<AdminPerm[]>([]);
  const [drafts, setDrafts] = useState<Record<string, AdminPerm[]>>({});
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  const canAppoint = fullAccess || perms.includes("appoint");
  const canLogoutAll = perms.includes("logout_all");
  // 渡せる機能。フル管理者は全部、管理人は自分が持っている機能だけ
  const grantable: AdminPerm[] = fullAccess ? PERM_OPTIONS.map((o) => o.key) : perms;

  const load = () => {
    if (!canAppoint) return;
    adminApi<ManagerItem[]>("/api/admin/managers")
      .then(setList)
      .catch((err) => setError(msg(err)));
  };

  useEffect(() => {
    load();
  }, []);

  const run = async (task: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setStatus("");
    setError("");
    try {
      await task();
      setStatus(done);
      load();
    } catch (err) {
      setError(msg(err));
    } finally {
      setBusy(false);
    }
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    const name = username.trim().toLowerCase();
    if (!name) return;
    void run(async () => {
      await adminApi("/api/admin/managers", post({ username: name, permissions: newPerms }));
      setUsername("");
      setNewPerms([]);
    }, "管理人に任命しました。");
  };

  const savePerms = (m: ManagerItem) => {
    const next = drafts[m.userId] ?? m.permissions;
    void run(
      () => adminApi(`/api/admin/managers/${m.userId}`, { method: "PATCH", body: JSON.stringify({ permissions: next }) }),
      `${m.displayName} さんの権限を保存しました。`
    );
  };

  const remove = (m: ManagerItem) => {
    if (!window.confirm(`${m.displayName}（@${m.username}）の管理人を取り消しますか？`)) return;
    void run(() => adminApi(`/api/admin/managers/${m.userId}`, delete_()), "管理人を取り消しました。");
  };

  const logoutOwners = () => {
    if (!window.confirm("パスワードでログインしている管理者を全員ログアウトさせます（管理人は対象外）。よろしいですか？\n（あなたのログインは残ります）")) return;
    void run(() => adminApi("/api/admin/logout-owners", post()), "パスワードでログインした管理者を強制ログアウトしました。");
  };

  const logoutAll = () => {
    if (!window.confirm("今ログインしている管理者（管理人を含む）を全員ログアウトさせます。よろしいですか？\n（あなたのログインは残ります）")) return;
    void run(() => adminApi("/api/admin/logout-all", post()), "管理者を一斉ログアウトしました。");
  };

  return (
    <>
      {error && <p className="notice error">{error}</p>}
      {status && <p className="admin-status">{status}</p>}

      {fullAccess && (
        <section className="admin-card">
          <h3 className="admin-section-title">パスワードでログインした管理者を強制ログアウト</h3>
          <p className="muted small">パスワードで入っている管理者を全員ログアウトさせます。管理人は対象外です。あなたのログインは残ります。</p>
          <button className="btn-danger" disabled={busy} onClick={logoutOwners}>
            強制ログアウト
          </button>
        </section>
      )}

      {canLogoutAll && (
        <section className="admin-card">
          <h3 className="admin-section-title">管理者を一斉ログアウト</h3>
          <p className="muted small">今ログインしている管理者（管理人・管理者パスワードの人）を全員ログアウトさせます。あなたのログインは残ります。</p>
          <button className="btn-danger" disabled={busy} onClick={logoutAll}>
            一斉ログアウト
          </button>
        </section>
      )}

      {canAppoint && (
        <>
          <section className="admin-card">
            <h3 className="admin-section-title">管理人を追加</h3>
            <p className="muted small">
              {fullAccess ? "ユーザー名で選んで、使える機能を決めます。" : "自分が持っている機能の中から、渡す機能を選べます。"}
              チャットの閲覧・メッセージ削除は、管理人には渡せません（フル管理者だけ）。
            </p>
            <form className="admin-inline" onSubmit={add}>
              <input className="auth-input" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="ユーザー名" autoCapitalize="none" />
              <button className="btn-primary" disabled={busy || !username.trim()}>
                追加
              </button>
            </form>
            <PermChecks value={newPerms} onChange={setNewPerms} allowed={grantable} />
          </section>

          <section className="admin-card">
            <h3 className="admin-section-title">管理人（{list?.length ?? 0}人）</h3>
            {!list ? (
              <p className="muted small">読み込み中…</p>
            ) : list.length === 0 ? (
              <p className="muted small">管理人はいません。</p>
            ) : (
              <ul className="admin-list">
                {list.map((m) => {
                  const draft = drafts[m.userId] ?? m.permissions;
                  return (
                    <li key={m.userId} className="admin-manager">
                      <div className="admin-row-text">
                        <strong>{m.displayName}</strong>
                        <small>
                          @{m.username} ・ 任命: {m.appointedBy}
                        </small>
                      </div>
                      {fullAccess ? (
                        <>
                          <PermChecks value={draft} onChange={(next) => setDrafts((d) => ({ ...d, [m.userId]: next }))} allowed={PERM_OPTIONS.map((o) => o.key)} />
                          <div className="admin-inline">
                            <button className="btn-primary" disabled={busy} onClick={() => savePerms(m)}>
                              権限を保存
                            </button>
                            <button className="btn-danger" disabled={busy} onClick={() => remove(m)}>
                              取り消す
                            </button>
                          </div>
                        </>
                      ) : (
                        <p className="muted small">{m.permissions.map(permLabel).join("、") || "使える機能はありません"}</p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </>
  );
}


function MaintenancePanel() {
  const [enabled, setEnabled] = useState(false);
  const [message, setMessage] = useState("メンテナンス中です。しばらくお待ちください。");
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    adminApi<{ enabled: boolean; message: string }>("/api/admin/maintenance")
      .then((data) => { setEnabled(data.enabled); setMessage(data.message); })
      .catch((err) => setError(msg(err)))
      .finally(() => setBusy(false));
  }, []);

  const save = async () => {
    setSaving(true); setError(""); setStatus("");
    try {
      const result = await adminApi<{ enabled: boolean; message: string }>("/api/admin/maintenance", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled, message })
      });
      setEnabled(result.enabled); setMessage(result.message);
      setStatus(result.enabled ? "メンテナンスモードを有効にしました。" : "メンテナンスモードを解除しました。");
    } catch (err) { setError(msg(err)); }
    finally { setSaving(false); }
  };

  if (busy) return <div className="boot">設定を読み込み中…</div>;
  return <section className="admin-stack">
    <section className="admin-card">
      <h2>メンテナンスモード</h2>
      <p className="muted">ここから切り替えると、サーバーの再起動なしで利用者向け機能を停止・再開できます。管理者パネルと稼働状況ページは引き続き利用できます。</p>
      <label className="admin-maintenance-toggle" style={{ display: "flex", alignItems: "center", gap: 10, margin: "18px 0" }}>
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        <strong>{enabled ? "メンテナンスモード：有効" : "メンテナンスモード：無効"}</strong>
      </label>
      <label className="field-label" htmlFor="maintenance-message">利用者に表示するメッセージ</label>
      <textarea id="maintenance-message" className="auth-input" rows={4} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="メンテナンス中です。しばらくお待ちください。" style={{ width: "100%", resize: "vertical", boxSizing: "border-box" }} />
      <p className="muted small">最大500文字。保存するとすぐに反映されます。</p>
      {error && <p className="notice error">{error}</p>}
      {status && <p className="notice">{status}</p>}
      <button className="btn-primary" disabled={saving} onClick={() => void save()}>{saving ? "保存中…" : "設定を保存"}</button>
    </section>
  </section>;
}

// お知らせ：開発チームから全ユーザーへ送る。開発チームのアイコンもここで設定できる
function AnnouncementPanel() {
  const [team, setTeam] = useState<UserDetail | null>(null);
  const [avatarVersion, setAvatarVersion] = useState(0);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  const loadTeam = () =>
    adminApi<UserDetail>(`/api/admin/users/${TEAM_ID}`)
      .then(setTeam)
      .catch((err) => setError(msg(err)));

  useEffect(() => {
    void loadTeam();
  }, []);

  const send = async () => {
    const text = body.trim();
    if (!text) return;
    if (!window.confirm("全ユーザーに、開発チームからお知らせを送りますか？\n送ったお知らせは取り消せません。")) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const result = await adminApi<{ ok: boolean; queued: number }>("/api/admin/announcements", post({ body: text }));
      setBody("");
      setStatus(`${result.queued}人に送信を始めました。全員に届くまで少し時間がかかることがあります。`);
    } catch (err) {
      setError(msg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="admin-stack">
      <section className="admin-card admin-team">
        <div className="admin-team-head">
          <Avatar userId={TEAM_ID} hasAvatar={team?.hasAvatar ?? false} name="SoraChat開発チーム" size={56} src={avatarSrc(TEAM_ID, avatarVersion)} />
          <div className="admin-hero-text">
            <h3 className="admin-section-title">SoraChat開発チーム</h3>
            <p className="muted small">お知らせの送り主です。全ユーザーの友だちに入っています。</p>
          </div>
        </div>
        {team && (
          <AvatarPanel
            user={team}
            onChanged={(message) => {
              setStatus(message);
              setAvatarVersion((v) => v + 1);
              void loadTeam();
            }}
            onError={setError}
          />
        )}
      </section>

      <section className="admin-card">
        <h3 className="admin-section-title">お知らせを送る</h3>
        <p className="muted small">全ユーザーの「SoraChat開発チーム」とのトークに届きます（通知も届きます）。</p>
        <textarea
          className="admin-textarea"
          value={body}
          maxLength={1000}
          onChange={(e) => setBody(e.target.value)}
          placeholder="お知らせの本文"
          rows={6}
        />
        <p className="muted small admin-count">{body.length}/1000</p>
        <div className="admin-actions">
          <button className="btn-primary" disabled={busy || !body.trim()} onClick={() => void send()}>
            {busy ? "送信中…" : "全ユーザーに送る"}
          </button>
        </div>
      </section>

      {status && <p className="admin-status">{status}</p>}
      {error && <p className="notice error">{error}</p>}
    </section>
  );
}

function BanTag({ ban }: { ban: BanInfo | null }) {
  if (!ban) return null;
  return <span className="admin-tag ban">{ban.permanent ? "永久BAN" : "利用停止"}</span>;
}

function UsersList({ go }: { go: Go }) {
  const [q, setQ] = useState("");
  const [users, setUsers] = useState<UserSummary[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      adminApi<UserSummary[]>(`/api/admin/users?q=${encodeURIComponent(q)}`)
        .then((list) => {
          setUsers(list);
          setError("");
        })
        .catch((err) => setError(msg(err)));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [q]);

  return (
    <section className="admin-stack">
      <div className="admin-search-wrap">
        <input className="admin-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ユーザー名・名前で検索" />
      </div>
      {error && <p className="notice error">{error}</p>}
      {!users ? (
        <p className="muted">読み込み中…</p>
      ) : users.length === 0 ? (
        <p className="muted admin-empty">該当するユーザーがいません。</p>
      ) : (
        <ul className="admin-list">
          {users.map((u) => (
            <li key={u.id}>
              <button className="admin-row" onClick={() => go(`/admin/users/${u.id}`)}>
                <Avatar userId={u.id} hasAvatar={u.hasAvatar} name={u.displayName} size={42} src={`/api/admin/users/${u.id}/avatar`} />
                <span className="admin-row-text">
                  <strong>
                    {u.displayName}
                    {u.sennin && <small className="admin-badge">仙人</small>}
                    {u.id === TEAM_ID && <small className="admin-badge">開発チーム</small>}
                  </strong>
                  <small>@{u.username}</small>
                </span>
                <BanTag ban={u.ban} />
                <span className="admin-chevron" aria-hidden="true">
                  ›
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** メッセージのキーワード検索。conversationId があれば、そのチャットの中だけを探す */
function MessageSearch({ conversationId, onOpen }: { conversationId?: string; onOpen: (hit: SearchHit) => boolean }) {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState(""); // 今の結果の検索語（「さらに」を押しても同じ語で続ける）
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const fetchPage = (q: string, before: string | null) => {
    const params = new URLSearchParams({ q });
    if (conversationId) params.set("conversationId", conversationId);
    if (before) params.set("before", before);
    return adminApi<{ hits: SearchHit[]; nextBefore: string | null }>(`/api/admin/messages/search?${params.toString()}`);
  };

  const search = async (event?: FormEvent) => {
    event?.preventDefault();
    const q = input.trim();
    if (!q) return;
    setBusy(true);
    setError("");
    setNote("");
    try {
      const res = await fetchPage(q, null);
      setQuery(q);
      setHits(res.hits);
      setNextBefore(res.nextBefore);
    } catch (err) {
      setError(msg(err));
    } finally {
      setBusy(false);
    }
  };

  const more = async () => {
    if (!nextBefore || !query) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetchPage(query, nextBefore);
      setHits((current) => [...(current ?? []), ...res.hits]);
      setNextBefore(res.nextBefore);
    } catch (err) {
      setError(msg(err));
    } finally {
      setBusy(false);
    }
  };

  const clear = () => {
    setInput("");
    setQuery("");
    setHits(null);
    setNextBefore(null);
    setError("");
    setNote("");
  };

  return (
    <section className="admin-card admin-search-panel">
      <form className="admin-inline" onSubmit={(e) => void search(e)}>
        <input
          className="admin-search"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={conversationId ? "このチャットのメッセージを検索" : "全チャットのメッセージをキーワードで検索"}
          maxLength={100}
        />
        <button className="btn-primary" disabled={busy || !input.trim()}>
          検索
        </button>
        {hits !== null && (
          <button type="button" className="btn-secondary" onClick={clear}>
            クリア
          </button>
        )}
      </form>
      {error && <p className="notice error">{error}</p>}
      {note && <p className="notice">{note}</p>}
      {hits !== null && (
        <>
          <p className="muted small">
            「{query}」の検索結果 {hits.length}件{nextBefore ? "（続きがあります）" : ""}
          </p>
          {hits.length === 0 && !nextBefore && <p className="muted small">一致するメッセージはありませんでした。</p>}
          {hits.length > 0 && (
            <ul className="admin-list">
              {hits.map((h) => (
                <li key={h.id}>
                  <button
                    className="admin-row"
                    onClick={() => {
                      if (!onOpen(h)) setNote("そのメッセージはまだ画面に読み込んでいません。「以前のメッセージを表示」で読み込んでから開いてください。");
                    }}
                  >
                    <span className="admin-row-text">
                      <strong>{h.snippet}</strong>
                      <small>
                        {h.conversationName} ・ {h.senderName} ・ {fmt(h.createdAt)}
                      </small>
                    </span>
                    <span className="admin-chevron" aria-hidden="true">
                      ›
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {nextBefore && (
            <button className="btn-secondary" disabled={busy} onClick={() => void more()}>
              {busy ? "検索中…" : "さらに古いメッセージを検索"}
            </button>
          )}
        </>
      )}
    </section>
  );
}

function ChatsList({ go }: { go: Go }) {
  const [q, setQ] = useState("");
  const [chats, setChats] = useState<ConvSummary[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    adminApi<ConvSummary[]>("/api/admin/conversations")
      .then((list) => {
        setChats(list);
        setHasMore(list.length === 100);
      })
      .catch((err) => setError(msg(err)));
  }, []);

  // 新しい順に100件ずつ読む。続きは最後のチャットの時刻より前から
  const loadMore = async () => {
    const last = chats?.[chats.length - 1];
    if (!last) return;
    setLoadingMore(true);
    try {
      const list = await adminApi<ConvSummary[]>(`/api/admin/conversations?before=${encodeURIComponent(last.lastMessageAt)}`);
      setChats((current) => [...(current ?? []), ...list]);
      setHasMore(list.length === 100);
    } catch (err) {
      setError(msg(err));
    } finally {
      setLoadingMore(false);
    }
  };

  // チャット名・メンバー名で絞り込む（読み込み済みの中から）。メッセージの中身は上の検索で探す
  const needle = q.trim().toLowerCase();
  const shown = (chats ?? []).filter(
    (c) =>
      !needle ||
      c.name.toLowerCase().includes(needle) ||
      c.members.some((m) => m.displayName.toLowerCase().includes(needle) || m.username.toLowerCase().includes(needle))
  );

  return (
    <section className="admin-stack">
      <MessageSearch onOpen={(hit) => {
        go(`/admin/chats/${hit.conversationId}`);
        return true;
      }} />
      <div className="admin-search-wrap">
        <input className="admin-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="チャット名・メンバー名で絞り込み" />
      </div>
      {error && <p className="notice error">{error}</p>}
      {!chats ? (
        <p className="muted">読み込み中…</p>
      ) : shown.length === 0 ? (
        <p className="muted admin-empty">チャットがありません。</p>
      ) : (
        <ul className="admin-list">
          {shown.map((c) => (
            <li key={c.id}>
              <button className="admin-row" onClick={() => go(`/admin/chats/${c.id}`)}>
                <span className="admin-chat-icon" aria-hidden="true">
                  {c.isGroup ? "◎" : "●"}
                </span>
                <span className="admin-row-text">
                  <strong>
                    {c.name}
                    {c.isOpen && <small className="admin-badge">オープン</small>}
                    {c.isGroup && !c.isOpen && <small className="admin-badge">グループ</small>}
                  </strong>
                  <small>
                    {c.memberCount}人 ・ {c.lastPreview ?? "まだメッセージがありません"}
                  </small>
                </span>
                <span className="admin-chevron" aria-hidden="true">
                  ›
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {hasMore && (
        <button className="btn-secondary" disabled={loadingMore} onClick={() => void loadMore()}>
          {loadingMore ? "読み込み中…" : "古いチャットを表示"}
        </button>
      )}
    </section>
  );
}

function UserPage({ id, go, fullAccess, perms }: { id: string; go: Go; fullAccess: boolean; perms: AdminPerm[] }) {
  const [user, setUser] = useState<UserDetail | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [friendName, setFriendName] = useState("");
  const [avatarVersion, setAvatarVersion] = useState(0);

  const load = () =>
    adminApi<UserDetail>(`/api/admin/users/${id}`)
      .then(setUser)
      .catch((err) => setError(msg(err)));

  useEffect(() => {
    setUser(null);
    setError("");
    setStatus("");
    void load();
  }, [id]);

  // 操作のあとは、状態の表示を更新する（アイコンは表示の番号を変えて、新しい画像を読み直す）
  const changed = (message: string, avatarChanged = false) => {
    setStatus(message);
    if (avatarChanged) setAvatarVersion((v) => v + 1);
    void load();
  };

  const addFriend = async (event: FormEvent) => {
    event.preventDefault();
    const username = friendName.trim().toLowerCase();
    if (!username) return;
    setStatus("");
    try {
      await adminApi(`/api/admin/users/${id}/friends`, post({ username }));
      setFriendName("");
      changed("友だちに追加しました。");
    } catch (err) {
      setStatus(msg(err));
    }
  };

  if (error) return <p className="notice error">{error}</p>;
  if (!user) return <p className="muted">読み込み中…</p>;

  return (
    <>
      <button className="admin-back" onClick={() => go("/admin")}>
        ← 一覧に戻る
      </button>

      <section className="admin-card admin-hero">
        <div className="admin-hero-avatar">
          <Avatar userId={user.id} hasAvatar={user.hasAvatar} name={user.displayName} size={84} src={avatarSrc(user.id, avatarVersion)} />
        </div>
        <div className="admin-hero-text">
          <h2>
            {user.displayName}
            {user.sennin && <small className="admin-badge">仙人</small>}
          </h2>
          <p className="muted">@{user.username}</p>
          {user.ban ? (
            <span className="admin-tag ban big">
              {user.ban.permanent ? "永久に利用停止中" : `利用停止中（${fmt(user.ban.until!)} まで）`}
            </span>
          ) : (
            <span className="admin-tag ok big">利用中</span>
          )}
        </div>
      </section>

      {status && <p className="admin-status">{status}</p>}

      <section className="admin-card">
        <h3 className="admin-section-title">基本情報</h3>
        <dl className="admin-dl">
          <dt>自己紹介</dt>
          <dd>{user.bio || "—"}</dd>
          <dt>連絡先</dt>
          <dd>{user.contact || "—"}</dd>
          <dt>Webサイト</dt>
          <dd>{user.profileUrl || "—"}</dd>
          <dt>登録日</dt>
          <dd>{fmt(user.createdAt)}</dd>
          <dt>ユーザーID</dt>
          <dd className="mono">{user.id}</dd>
        </dl>
      </section>

      {perms.includes("profile") && <AvatarPanel user={user} onChanged={(message) => changed(message, true)} onError={setStatus} />}

      {perms.includes("ban") && <BanPanel user={user} onChanged={changed} onError={setStatus} />}

      {perms.includes("ban") && <IpPanel user={user} onChanged={changed} onError={setStatus} />}

      {fullAccess && <PurgePanel user={user} onDone={() => go("/admin")} onError={setStatus} />}

      {perms.includes("profile") && <PasswordPanel user={user} onChanged={changed} onError={setStatus} />}

      {/* 友だちの追加は通常管理者も可能（操作のみ）。一覧・関係の閲覧はフルアクセス時のみ */}
      {perms.includes("profile") && (
        <section className="admin-card">
          <h3 className="admin-section-title">友だちを追加</h3>
          <p className="muted small">管理者は、相手の承認なしで誰とでも友だちにできます。</p>
          <form className="admin-inline" onSubmit={addFriend}>
            <input className="auth-input" value={friendName} onChange={(e) => setFriendName(e.target.value)} placeholder="ユーザー名" autoCapitalize="none" />
            <button className="btn-primary" disabled={!friendName.trim()}>
              追加
            </button>
          </form>
        </section>
      )}

      {fullAccess && (
        <>
          <section className="admin-card">
            <h3 className="admin-section-title">友だち（{user.friends.length}人）</h3>
            {user.friends.length === 0 ? (
              <p className="muted small">友だちはいません。</p>
            ) : (
              <ul className="admin-list">
                {user.friends.map((f) => (
                  <li key={f.id}>
                    <button className="admin-row" onClick={() => go(`/admin/users/${f.id}`)}>
                      <Avatar userId={f.id} hasAvatar={f.hasAvatar} name={f.displayName} size={36} src={`/api/admin/users/${f.id}/avatar`} />
                      <span className="admin-row-text">
                        <strong>{f.displayName}</strong>
                        <small>@{f.username}</small>
                      </span>
                      <BanTag ban={f.ban} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="admin-card">
            <h3 className="admin-section-title">参加しているチャット（{user.conversations.length}件）</h3>
            {user.conversations.length === 0 ? (
              <p className="muted small">参加しているチャットはありません。</p>
            ) : (
              <ul className="admin-list">
                {user.conversations.map((c) => (
                  <li key={c.id}>
                    <button className="admin-row" onClick={() => go(`/admin/chats/${c.id}`)}>
                      <span className="admin-chat-icon" aria-hidden="true">
                        {c.isGroup ? "◎" : "●"}
                      </span>
                      <span className="admin-row-text">
                        <strong>
                          {c.name}
                          {c.isOpen && <small className="admin-badge">オープン</small>}
                        </strong>
                        <small>{c.memberCount}人</small>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </>
  );
}

// パスワードの再設定。今のパスワードは見られない（保存されているのはハッシュだけ）。新しく設定して本人に伝える
function PasswordPanel({ user, onChanged, onError }: { user: UserDetail; onChanged: (message: string) => void; onError: (message: string) => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid = password.length >= 8 && password.length <= 72;

  const apply = async () => {
    if (!valid) {
      setError("8文字以上72文字以内で入力してください。");
      return;
    }
    if (!window.confirm(`${user.displayName} のパスワードを新しく設定しますか？\n今のログインは全て切れます。`)) return;
    setBusy(true);
    setError("");
    try {
      await adminApi(`/api/admin/users/${user.id}/password`, post({ password }));
      setPassword("");
      onChanged("パスワードを再設定しました。新しいパスワードを本人にお伝えください。");
    } catch (err) {
      setError(msg(err));
      onError(msg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="admin-card">
      <h3 className="admin-section-title">パスワードの再設定</h3>
      <p className="muted small">今のパスワードは見られません。新しく設定して、本人にお伝えください。入力中の文字は画面に表示されます。</p>
      <label className="admin-field">
        <span className="muted small">新しいパスワード（8〜72文字）</span>
        <input
          className="auth-input"
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          value={password}
          maxLength={72}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="新しいパスワード"
        />
      </label>
      {error && <p className="notice error">{error}</p>}
      <div className="admin-actions">
        <button className="btn-primary" disabled={busy || !password} onClick={() => void apply()}>
          {busy ? "設定中…" : "パスワードを設定する"}
        </button>
      </div>
    </section>
  );
}

// アイコン画像の設定・削除（不適切な画像の差し替えや削除ができる）
function AvatarPanel({ user, onChanged, onError }: { user: UserDetail; onChanged: (message: string) => void; onError: (message: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const upload = async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    setBusy(true);
    try {
      await adminApi(`/api/admin/users/${user.id}/avatar`, { method: "POST", body: form });
      onChanged("アイコンを設定しました。");
    } catch (err) {
      onError(msg(err));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const remove = async () => {
    if (!window.confirm(`${user.displayName} のアイコンを削除しますか？\n削除すると、名前の1文字が表示されます。`)) return;
    setBusy(true);
    try {
      await adminApi(`/api/admin/users/${user.id}/avatar`, delete_());
      onChanged("アイコンを削除しました。");
    } catch (err) {
      onError(msg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="admin-card">
      <h3 className="admin-section-title">アイコン画像</h3>
      <p className="muted small">JPEG・PNG・WebP・GIF（10MBまで）を設定できます。</p>
      <div className="admin-avatar-actions">
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
          }}
        />
        <button className="btn-secondary" disabled={busy} onClick={() => inputRef.current?.click()}>
          {busy ? "処理中…" : user.hasAvatar ? "画像を差し替える" : "画像を設定する"}
        </button>
        {user.hasAvatar && (
          <button className="btn-danger" disabled={busy} onClick={() => void remove()}>
            画像を削除
          </button>
        )}
      </div>
    </section>
  );
}

// 利用停止（BAN）。期間を指定するか、永久にするかを選ぶ
// IP BAN の一覧（BAN した IP の解除・IP の手入力による追加）
function IpBanPanel() {
  const [list, setList] = useState<{ ip: string; reason: string | null; createdAt: string }[] | null>(null);
  const [ip, setIp] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const load = () =>
    adminApi<{ ip: string; reason: string | null; createdAt: string }[]>("/api/admin/ip-bans")
      .then(setList)
      .catch((err) => setError(msg(err)));
  useEffect(() => {
    void load();
  }, []);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await adminApi("/api/admin/ip-bans", post({ ip: ip.trim(), reason: reason.trim() }));
      setIp("");
      setReason("");
      setNotice("IPを利用停止にしました。");
      await load();
    } catch (err) {
      setError(msg(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (target: string) => {
    if (!window.confirm(`${target} のIP BANを解除しますか？`)) return;
    setError("");
    setNotice("");
    try {
      await adminApi(`/api/admin/ip-bans/${encodeURIComponent(target)}`, delete_());
      setNotice("IP BANを解除しました。");
      await load();
    } catch (err) {
      setError(msg(err));
    }
  };

  return (
    <>
      <section className="admin-card">
        <h2>IP BAN</h2>
        <p className="muted small">BAN したIPからは、このアプリの通信（ログイン・登録・トークなど）がすべて止まります。管理者パネルは止まりません。</p>
        <form className="admin-inline-form" onSubmit={add}>
          <input className="auth-input" value={ip} onChange={(e) => setIp(e.target.value)} placeholder="IPアドレス（例：203.0.113.10）" autoCapitalize="none" spellCheck={false} />
          <input className="auth-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="理由（任意）" maxLength={200} />
          <button className="btn-primary" disabled={busy || !ip.trim()}>
            {busy ? "追加中…" : "IPをBANする"}
          </button>
        </form>
        {notice && <p className="notice center">{notice}</p>}
        {error && <p className="notice error center">{error}</p>}
      </section>

      <section className="admin-card">
        <h3 className="admin-section-title">BAN中のIP（{list?.length ?? 0}件）</h3>
        {list === null ? (
          <p className="muted small">読み込み中…</p>
        ) : list.length === 0 ? (
          <p className="muted small">BANしているIPはありません。</p>
        ) : (
          <ul className="admin-list">
            {list.map((row) => (
              <li key={row.ip}>
                <div className="admin-row">
                  <span className="admin-row-text">
                    <strong>{row.ip}</strong>
                    <small>
                      {fmt(row.createdAt)}
                      {row.reason ? `・理由：${row.reason}` : ""}
                    </small>
                  </span>
                  <button className="btn-secondary" onClick={() => void remove(row.ip)}>
                    解除
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

// ユーザーのIP（登録時・最後のログイン時）と、そのIPをBANする。IP が記録されていないときは手入力のモーダルを出す
function IpPanel({ user, onChanged, onError }: { user: UserDetail; onChanged: (message: string) => void; onError: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState<{ message: string } | null>(null);
  const [manualError, setManualError] = useState("");

  const ban = async (source: "last" | "signup" | "manual", ip?: string) => {
    const label = source === "manual" ? "入力されたIP" : source === "last" ? "最後のログインのIP" : "登録時のIP";
    if (!window.confirm(`${user.displayName} の${label}をBANしますか？\nそのIPからは、どのアカウントでもアプリが使えなくなります。`)) return;
    setBusy(true);
    setManualError("");
    try {
      await adminApi(`/api/admin/users/${user.id}/ip-ban`, post({ source, ip, reason: `${user.username} の${label}` }));
      setManual(null);
      onChanged(`${label}をBANしました。`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        // IP が記録されていない：手入力のモーダルを出す
        setManual({ message: `${user.displayName} のIPアドレスは記録されていません。\nわかっているIPアドレスを入力してください。` });
      } else if (manual) {
        setManualError(msg(err));
      } else {
        onError(msg(err));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="admin-card">
      <h3 className="admin-section-title">IP・招待</h3>
      <dl className="admin-facts">
        <div>
          <dt>登録時のIP</dt>
          <dd>{user.signupIp ?? "未記録"}</dd>
        </div>
        <div>
          <dt>最後のログインのIP</dt>
          <dd>{user.lastIp ?? "未記録"}</dd>
        </div>
      </dl>
      <div className="admin-ip-actions">
        <button className="btn-secondary" disabled={busy || !user.lastIp} onClick={() => void ban("last")}>
          最後のIPをBAN
        </button>
        <button className="btn-secondary" disabled={busy || !user.signupIp} onClick={() => void ban("signup")}>
          登録時のIPをBAN
        </button>
        <button className="btn-secondary" disabled={busy} onClick={() => setManual({ message: "IPアドレスを入力すると、そのIPをBANします。" })}>
          IPを手入力してBAN
        </button>
      </div>
      {manual && (
        <ManualIpModal
          title="IPアドレスを入力"
          message={manual.message}
          busy={busy}
          error={manualError}
          confirmLabel="BANする"
          onSubmit={(value) => void ban("manual", value)}
          onCancel={() => {
            setManual(null);
            setManualError("");
          }}
        />
      )}
    </section>
  );
}

function BanPanel({ user, onChanged, onError }: { user: UserDetail; onChanged: (message: string) => void; onError: (message: string) => void }) {
  const [mode, setMode] = useState<"duration" | "permanent">("duration");
  const [amount, setAmount] = useState("3");
  const [unit, setUnit] = useState<Unit>("days");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const ban = user.ban;
  const [reason, setReason] = useState(user.ban?.reason ?? "");
  const amountNumber = Number(amount);
  const validAmount = Number.isInteger(amountNumber) && amountNumber >= 1 && amountNumber <= 100000;
  const label = mode === "permanent" ? "永久" : `${amountNumber}${UNIT_LABEL[unit]}`;

  const apply = async () => {
    if (mode === "duration" && !validAmount) {
      setError("1以上の整数を入力してください。");
      return;
    }
    if (!window.confirm(`${user.displayName} を${label}利用停止にしますか？\n利用者の画面は「バンされました」の表示に切り替わります。`)) return;
    setBusy(true);
    setError("");
    try {
      const period = mode === "permanent" ? { permanent: true } : { permanent: false, amount: amountNumber, unit };
      const body = { ...period, reason: reason.trim() };
      await adminApi(`/api/admin/users/${user.id}/ban`, post(body));
      onChanged(`${label}の利用停止にしました。`);
    } catch (err) {
      onError(msg(err));
    } finally {
      setBusy(false);
    }
  };

  const unban = async () => {
    if (!window.confirm(`${user.displayName} の利用停止を解除しますか？`)) return;
    setBusy(true);
    try {
      await adminApi(`/api/admin/users/${user.id}/unban`, post());
      onChanged("利用停止を解除しました。");
    } catch (err) {
      onError(msg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="admin-card">
      <h3 className="admin-section-title">利用停止（BAN）</h3>
      {ban ? (
        <div className="admin-ban-now">
          <strong>
            {ban.permanent ? "永久に利用停止中です" : `${fmt(ban.until!)} まで利用停止中`}
          </strong>
          {!ban.permanent && <small>残り {formatRemaining(new Date(ban.until!).getTime() - Date.now())}</small>}
          {ban.reason && <small>理由：{ban.reason}</small>}
        </div>
      ) : (
        <p className="muted small">いまは利用中です。停止する期間を選んでください。</p>
      )}

      <div className="admin-segment small" role="radiogroup" aria-label="利用停止の種類">
        <button type="button" role="radio" aria-checked={mode === "duration"} className={mode === "duration" ? "on" : ""} onClick={() => setMode("duration")}>
          期間を指定
        </button>
        <button type="button" role="radio" aria-checked={mode === "permanent"} className={mode === "permanent" ? "on danger" : ""} onClick={() => setMode("permanent")}>
          永久
        </button>
      </div>

      {mode === "duration" ? (
        <div className="admin-ban-duration">
          <input
            className="auth-input"
            type="number"
            inputMode="numeric"
            min={1}
            max={100000}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-label="期間の数"
          />
          <select className="admin-select" value={unit} onChange={(e) => setUnit(e.target.value as Unit)} aria-label="期間の単位">
            <option value="minutes">分</option>
            <option value="hours">時間</option>
            <option value="days">日</option>
          </select>
        </div>
      ) : (
        <p className="admin-warn">永久の利用停止は、解除するまで続きます。</p>
      )}

      <label className="admin-field">
        <span className="muted small">理由（任意・利用者の画面に表示されます）</span>
        <input
          className="auth-input"
          value={reason}
          maxLength={200}
          onChange={(e) => setReason(e.target.value)}
          placeholder="例：不適切な投稿のため"
        />
      </label>

      {error && <p className="notice error">{error}</p>}

      <div className="admin-actions">
        <button
          className={mode === "permanent" ? "btn-danger" : "btn-primary"}
          disabled={busy || (mode === "duration" && !validAmount)}
          onClick={() => void apply()}
        >
          {ban ? `${label}に変更する` : `${label}の利用停止にする`}
        </button>
        {ban && (
          <button className="btn-secondary" disabled={busy} onClick={() => void unban()}>
            解除する
          </button>
        )}
      </div>
    </section>
  );
}

function PurgePanel({ user, onDone, onError }: { user: UserDetail; onDone: () => void; onError: (message: string) => void }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = typed.trim() === user.username;

  const purge = async () => {
    if (!ready) return;
    if (
      !window.confirm(
        `${user.displayName}（@${user.username}）を完全に削除します。\n送ったメッセージ・画像・友だち・投票・ノートなどがすべて消えて、元に戻せません。\n本当によろしいですか？`
      )
    )
      return;
    setBusy(true);
    try {
      await adminApi(`/api/admin/users/${user.id}/purge`, { method: "DELETE", body: JSON.stringify({ confirm: typed.trim() }) });
      onDone();
    } catch (err) {
      onError(msg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="admin-card admin-danger-card">
      <h3 className="admin-section-title">アカウントの完全削除</h3>
      <p className="admin-warn">
        このユーザーと、送ったメッセージ・画像・友だち関係・投票・ノートなどを完全に消します。元に戻せません。
        一時的に止めたいだけなら、上の「利用停止（BAN）」を使ってください。
      </p>
      <label className="admin-field">
        <span className="muted small">確認のため、ユーザー名（@{user.username}）を入力してください</span>
        <input
          className="auth-input"
          value={typed}
          maxLength={40}
          autoComplete="off"
          onChange={(e) => setTyped(e.target.value)}
          placeholder={user.username}
        />
      </label>
      <div className="admin-actions">
        <button className="btn-danger" disabled={busy || !ready} onClick={() => void purge()}>
          完全に削除する
        </button>
      </div>
    </section>
  );
}

function ChatPage({ id, go }: { id: string; go: Go }) {
  const [info, setInfo] = useState<ConvSummary | null>(null);
  const [messages, setMessages] = useState<AdminMessage[]>([]);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setInfo(null);
    setMessages([]);
    setError("");
    Promise.all([
      adminApi<ConvSummary>(`/api/admin/conversations/${id}`),
      adminApi<AdminMessage[]>(`/api/admin/conversations/${id}/messages`)
    ])
      .then(([summary, list]) => {
        setInfo(summary);
        setMessages(list);
        setHasOlder(list.length === 50);
      })
      .catch((err) => setError(msg(err)));
  }, [id]);

  const loadOlder = async () => {
    const oldest = messages[0];
    if (!oldest) return;
    setLoadingOlder(true);
    try {
      const list = await adminApi<AdminMessage[]>(`/api/admin/conversations/${id}/messages?before=${encodeURIComponent(oldest.createdAt)}`);
      setMessages((current) => [...list, ...current]);
      setHasOlder(list.length === 50);
    } catch (err) {
      setError(msg(err));
    } finally {
      setLoadingOlder(false);
    }
  };

  // メッセージを完全に削除する（取り消しの表示は残さない。相手の画面からも消える）
  const removeMessage = async (messageId: string) => {
    if (!window.confirm("このメッセージを削除しますか？\n削除すると、相手の画面からも消えます（取り消しの表示は残りません）。")) return;
    try {
      await adminApi(`/api/admin/messages/${messageId}`, delete_());
      setMessages((current) => current.filter((m) => m.id !== messageId));
    } catch (err) {
      setError(msg(err));
    }
  };

  if (error) return <p className="notice error">{error}</p>;
  if (!info) return <p className="muted">読み込み中…</p>;

  return (
    <>
      <button className="admin-back" onClick={() => go("/admin")}>
        ← 一覧に戻る
      </button>
      <section className="admin-card">
        <h2 className="admin-chat-title">{info.name}</h2>
        <p className="muted small">
          {info.isOpen ? "オープンチャット・" : info.isGroup ? "グループ・" : "1対1・"}
          {info.memberCount}人 ・ 閲覧のみ（管理者は送信・編集できません）
        </p>
        <div className="admin-members">
          {info.members.map((m) => (
            <button key={m.id} className="admin-chip" onClick={() => go(`/admin/users/${m.id}`)}>
              {m.displayName}（@{m.username}）{m.role === "owner" ? " ・管理者" : ""}
            </button>
          ))}
        </div>
      </section>

      <MessageSearch
        conversationId={id}
        onOpen={(hit) => {
          const el = document.getElementById(`admin-msg-${hit.id}`);
          if (!el) return false;
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          return true;
        }}
      />

      <div className="admin-msgs">
        {hasOlder && (
          <button className="btn-secondary" disabled={loadingOlder} onClick={() => void loadOlder()}>
            {loadingOlder ? "読み込み中…" : "以前のメッセージを表示"}
          </button>
        )}
        {messages.length === 0 && <p className="muted small">メッセージはまだありません。</p>}
        {messages.map((m) => (
          <div key={m.id} id={`admin-msg-${m.id}`} className="admin-msg">
            <div className="admin-msg-head">
              <strong>{m.senderName}</strong>
              <time>{fmt(m.createdAt)}</time>
              {m.edited && !m.deleted && <span>編集済み</span>}
              <button className="admin-msg-delete" onClick={() => void removeMessage(m.id)}>
                削除
              </button>
            </div>
            {m.deleted ? (
              <p className="deleted">送信を取り消しました</p>
            ) : m.kind === "text" || m.kind === "system" ? (
              <p>{m.body}</p>
            ) : m.kind === "poll" ? (
              <p className="muted">投票：{m.body ?? ""}</p>
            ) : (
              <p className="muted">（{m.label ?? m.kind}）</p>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

// ---- アンケート：作成・配信・結果 ----
type SurveyListItem = { id: string; title: string; active: boolean; publishedAt: string | null; createdAt: string | null; questionCount: number; answerCount: number };
type SurveyDetail = {
  id: string;
  title: string;
  description: string;
  active: boolean;
  respondents: number;
  questions: { id: string; text: string; type: "single" | "multi" | "text"; required: boolean; options: string[]; counts: number[]; texts: string[] }[];
};
type DraftQuestion = { text: string; type: "single" | "multi" | "text"; options: string; required: boolean };
const TYPE_LABEL: Record<DraftQuestion["type"], string> = { single: "1つ選ぶ", multi: "複数選ぶ", text: "自由記述" };
const emptyQuestion = (): DraftQuestion => ({ text: "", type: "single", options: "", required: true });
const optionLines = (text: string) => text.split("\n").map((s) => s.trim()).filter(Boolean);

function SurveyPanel() {
  const [list, setList] = useState<SurveyListItem[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  const load = () =>
    adminApi<SurveyListItem[]>("/api/admin/surveys")
      .then(setList)
      .catch((err) => setError(msg(err)));

  useEffect(() => {
    void load();
  }, []);

  const setActive = async (item: SurveyListItem, active: boolean) => {
    if (active && !window.confirm(`「${item.title}」を配信しますか？\n利用者はアプリを開くと、必ず回答する画面が出ます。`)) return;
    setError("");
    try {
      await adminApi(`/api/admin/surveys/${item.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ active }) });
      setStatus(active ? "配信を始めました。" : "配信を止めました。");
      void load();
    } catch (err) {
      setError(msg(err));
    }
  };

  const remove = async (item: SurveyListItem) => {
    if (!window.confirm(`「${item.title}」を削除しますか？\n回答もすべて消え、元に戻せません。`)) return;
    setError("");
    try {
      await adminApi(`/api/admin/surveys/${item.id}`, delete_());
      setStatus("削除しました。");
      if (openId === item.id) setOpenId(null);
      void load();
    } catch (err) {
      setError(msg(err));
    }
  };

  return (
    <section className="admin-stack">
      <section className="admin-card">
        <div className="admin-actions">
          <h3 className="admin-section-title">アンケート</h3>
          <button className="btn-primary" onClick={() => { setCreating((v) => !v); setError(""); setStatus(""); }}>
            {creating ? "閉じる" : "新しいアンケートを作る"}
          </button>
        </div>
        <p className="muted small">配信中のアンケートは、利用者がアプリを開くと、必ず回答する画面として出ます。回答を送ると、そのアンケートは出なくなります。</p>
      </section>

      {creating && (
        <SurveyCreator
          onCreated={(message) => {
            setCreating(false);
            setStatus(message);
            void load();
          }}
          onError={setError}
        />
      )}

      {list === null && !error && <p className="muted center">読み込み中…</p>}
      {list?.length === 0 && <p className="muted center">アンケートはまだありません。</p>}
      {list?.map((item) => (
        <section className="admin-card" key={item.id}>
          <strong>{item.title}</strong>
          <p className="muted small">
            {item.active ? "配信中" : item.publishedAt ? "配信を止めています" : "下書き"} ・ 質問 {item.questionCount}問 ・ 回答 {item.answerCount}件
          </p>
          <div className="admin-actions">
            {item.active ? (
              <button className="btn-small" onClick={() => void setActive(item, false)}>配信を止める</button>
            ) : (
              <button className="btn-small accent" onClick={() => void setActive(item, true)}>配信する</button>
            )}
            <button className="btn-small" onClick={() => setOpenId(openId === item.id ? null : item.id)}>
              {openId === item.id ? "結果を閉じる" : "結果を見る"}
            </button>
            <button className="btn-small danger" onClick={() => void remove(item)}>削除</button>
          </div>
          {openId === item.id && <SurveyResults id={item.id} />}
        </section>
      ))}

      {status && <p className="admin-status">{status}</p>}
      {error && <p className="notice error">{error}</p>}
    </section>
  );
}

function SurveyCreator({ onCreated, onError }: { onCreated: (message: string) => void; onError: (message: string) => void }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [questions, setQuestions] = useState<DraftQuestion[]>([emptyQuestion()]);
  const [busy, setBusy] = useState(false);

  const update = (i: number, patch: Partial<DraftQuestion>) => setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const canSave = title.trim().length > 0 && questions.every((q) => q.text.trim() && (q.type === "text" || optionLines(q.options).length >= 2));

  const save = async (publish: boolean) => {
    if (publish && !window.confirm("このアンケートを配信しますか？\n利用者はアプリを開くと、必ず回答する画面が出ます。")) return;
    setBusy(true);
    onError("");
    try {
      await adminApi("/api/admin/surveys", post({
        title: title.trim(),
        description: description.trim(),
        publish,
        questions: questions.map((q) => ({
          text: q.text.trim(),
          type: q.type,
          required: q.required,
          options: q.type === "text" ? [] : optionLines(q.options)
        }))
      }));
      onCreated(publish ? "アンケートを配信しました。" : "下書きを保存しました。");
    } catch (err) {
      onError(msg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="admin-card">
      <h3 className="admin-section-title">新しいアンケート</h3>
      <label className="field-label" htmlFor="survey-title">タイトル</label>
      <input id="survey-title" className="auth-input" value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} placeholder="例：利用者アンケート" />
      <label className="field-label" htmlFor="survey-desc">説明（任意）</label>
      <textarea id="survey-desc" className="admin-textarea" rows={3} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />

      {questions.map((q, i) => (
        <div className="survey-draft-q" key={i}>
          <div className="admin-actions">
            <strong>質問 {i + 1}</strong>
            {questions.length > 1 && (
              <button className="btn-small" onClick={() => setQuestions((qs) => qs.filter((_, j) => j !== i))}>削除</button>
            )}
          </div>
          <input className="auth-input" placeholder="質問文" maxLength={200} value={q.text} onChange={(e) => update(i, { text: e.target.value })} />
          <select className="auth-input" value={q.type} onChange={(e) => update(i, { type: e.target.value as DraftQuestion["type"] })}>
            {(Object.keys(TYPE_LABEL) as DraftQuestion["type"][]).map((t) => (
              <option key={t} value={t}>{TYPE_LABEL[t]}</option>
            ))}
          </select>
          {q.type !== "text" && (
            <textarea className="admin-textarea" rows={4} placeholder={"選択肢を1行に1つずつ書く（2つ以上）"} value={q.options} onChange={(e) => update(i, { options: e.target.value })} />
          )}
          <label className="admin-actions">
            <input type="checkbox" checked={q.required} onChange={(e) => update(i, { required: e.target.checked })} /> 必須（答えないと回答を送れません）
          </label>
        </div>
      ))}
      {questions.length < 20 && (
        <button className="btn-small" onClick={() => setQuestions((qs) => [...qs, emptyQuestion()])}>質問を追加</button>
      )}

      <div className="admin-actions">
        <button className="btn-secondary" disabled={busy || !canSave} onClick={() => void save(false)}>下書きで保存</button>
        <button className="btn-primary" disabled={busy || !canSave} onClick={() => void save(true)}>保存して配信する</button>
      </div>
    </section>
  );
}

function SurveyResults({ id }: { id: string }) {
  const [detail, setDetail] = useState<SurveyDetail | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    adminApi<SurveyDetail>(`/api/admin/surveys/${id}`)
      .then(setDetail)
      .catch((err) => setError(msg(err)));
  }, [id]);
  if (error) return <p className="notice error">{error}</p>;
  if (!detail) return <p className="muted small">読み込み中…</p>;
  return (
    <div className="survey-results">
      <p className="muted small">回答者 {detail.respondents}人（誰が答えたかは表示しません）</p>
      {detail.questions.map((q, i) => (
        <section className="survey-result-q" key={q.id}>
          <strong>{i + 1}. {q.text}</strong>{" "}
          <span className="muted small">（{TYPE_LABEL[q.type]}{q.required ? "・必須" : ""}）</span>
          {q.type === "text" ? (
            q.texts.length ? (
              <ul className="survey-result-texts">{q.texts.map((t, j) => <li key={j}>{t}</li>)}</ul>
            ) : (
              <p className="muted small">回答はまだありません。</p>
            )
          ) : (
            <ul className="survey-result-counts">
              {q.options.map((option, j) => {
                const n = q.counts[j] ?? 0;
                const pct = detail.respondents ? Math.round((n / detail.respondents) * 100) : 0;
                return (
                  <li key={j}>
                    <span>{option}</span>
                    <span className="muted small">{n}人（{pct}%）</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}


// 利用者から /fordev に届いた、お問い合わせ・欲しい機能の一覧
type FeedbackItem = {
  id: string;
  kind: "contact" | "feature";
  title: string;
  body: string;
  contact: string | null;
  status: "new" | "reviewing" | "done";
  created_at: string;
  user: { username: string; displayName: string } | null;
};
const FEEDBACK_STATUS_LABEL: Record<FeedbackItem["status"], string> = { new: "未対応", reviewing: "確認中", done: "対応済み" };
const FEEDBACK_KIND_LABEL: Record<FeedbackItem["kind"], string> = { contact: "お問い合わせ", feature: "欲しい機能" };

function FeedbackPanel() {
  const [filter, setFilter] = useState<"" | FeedbackItem["status"]>("new");
  const [list, setList] = useState<FeedbackItem[] | null>(null);
  const [error, setError] = useState("");

  const load = () => {
    setError("");
    adminApi<FeedbackItem[]>(`/api/admin/feedback${filter ? `?status=${filter}` : ""}`)
      .then(setList)
      .catch((err) => setError(msg(err)));
  };

  useEffect(() => {
    setList(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  const setStatus = async (item: FeedbackItem, status: FeedbackItem["status"]) => {
    setError("");
    try {
      await adminApi(`/api/admin/feedback/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status })
      });
      load();
    } catch (err) {
      setError(msg(err));
    }
  };

  return (
    <section className="feedback-panel">
      <div className="admin-segment" role="tablist">
        {(["new", "reviewing", "done", ""] as const).map((value) => (
          <button key={value || "all"} role="tab" aria-selected={filter === value} className={filter === value ? "on" : ""} onClick={() => setFilter(value)}>
            {value ? FEEDBACK_STATUS_LABEL[value] : "すべて"}
          </button>
        ))}
      </div>
      {error && <p className="notice error">{error}</p>}
      {list === null ? (
        <p className="notice center">読み込んでいます…</p>
      ) : list.length === 0 ? (
        <p className="notice center muted">該当する内容はありません。</p>
      ) : (
        <ul className="feedback-list">
          {list.map((item) => (
            <li key={item.id} className={`feedback-card kind-${item.kind} status-${item.status}`}>
              <div className="feedback-meta">
                <span className="feedback-kind">{FEEDBACK_KIND_LABEL[item.kind]}</span>
                <span className="muted small">{fmt(item.created_at)}</span>
                <span className="feedback-who">
                  {item.user ? `${item.user.displayName}（@${item.user.username}）` : "（退会したユーザー）"}
                </span>
              </div>
              <strong className="feedback-title">{item.title}</strong>
              <p className="feedback-body">{item.body}</p>
              {item.contact && <p className="muted small">連絡先：{item.contact}</p>}
              <div className="feedback-actions">
                {(["new", "reviewing", "done"] as const).map((value) => (
                  <button key={value} className={item.status === value ? "on" : ""} disabled={item.status === value} onClick={() => void setStatus(item, value)}>
                    {FEEDBACK_STATUS_LABEL[value]}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
