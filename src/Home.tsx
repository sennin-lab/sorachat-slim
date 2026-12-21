import { useCallback, useEffect, useRef, useState } from "react";
import { matchPath, useLocation, useNavigate } from "react-router-dom";
import { api, post } from "./api";
import { ChatView } from "./ChatView";
import { cachedConversations, loadConversationsDb, saveConversations } from "./cache";
import { prefetchMessages } from "./prefetch";
import { ConversationList } from "./ConversationList";
import { connectRealtime, onDataEvent, startDataSync } from "./realtime";
import { refreshPush } from "./push";
import { NotifyPrompt } from "./NotifyPrompt";
import { SenninLinkPrompt } from "./SenninLinkPrompt";
import { fetchSenninEnabled, shouldAskSenninLink } from "./senninLink";
import { getDesign } from "./design";
import { OpenChatSheet } from "./OpenChatSheet";
import { YouTubeSheet } from "./YouTubeSheet";
import { BoardSheet } from "./BoardSheet";
import { StampMarketSheet } from "./StampMarketSheet";
import { MemoSheet } from "./MemoSheet";
import { ChatBootScreen } from "./Loading";
import { AddFriendSheet } from "./AddFriendSheet";
import { FriendsTab } from "./FriendsTab";
import { Icon } from "./Icon";
import { NewChatSheet } from "./NewChatSheet";
import { ChristmasSheet } from "./ChristmasSheet";
import { ProfileSheet } from "./ProfileSheet";
import { SettingsSheet } from "./SettingsSheet";
import { UserProfileSheet } from "./UserProfileSheet";
import { Avatar } from "./Avatar";
import { SENNIN_BOT_ID } from "./robot";
import type { Conversation, Friend, Me } from "./types";
import { saveFriends, syncAvatars } from "./avatarCache";

type Tab = "talk" | "friends" | "more";

// 「あとで」を押したら、この日数のあいだは通知の確認を出さない
const NOTIFY_LATER_KEY = "sorachat-notify-later";
const NOTIFY_LATER_DAYS = 3;

// 通知がオフ（または許可されていない）ときだけ確認を出す。通知に対応していない環境では出さない
const shouldAskNotify = (me: Me) => {
  if (!("Notification" in window) || !("PushManager" in window)) return false;
  if (me.notifyDm && Notification.permission === "granted") return false;
  try {
    const last = Number(localStorage.getItem(NOTIFY_LATER_KEY));
    if (last && Date.now() - last < NOTIFY_LATER_DAYS * 24 * 60 * 60 * 1000) return false;
  } catch {
    return true;
  }
  return true;
};

// URL とタブの対応。プロフィールなどの重ねて表示する画面では null（直前のタブを保つ）
const tabOfPath = (path: string): Tab | null => {
  if (path.startsWith("/friends")) return "friends";
  if (path.startsWith("/more")) return "more";
  if (path === "/" || path.startsWith("/home") || path.startsWith("/dm/") || path.startsWith("/groupchat/")) return "talk";
  return null;
};

const TAB_PATH: Record<Tab, string> = { talk: "/home", friends: "/friends", more: "/more" };

// 仙人アカウントの連携の結果（?sennin_link=ok|error&msg=…）。読んだら一度だけ出す
function readSenninLinkNotice(): string | null {
  const params = new URLSearchParams(window.location.search);
  // ポイント連携（sennin_points）の戻りも、同じ形で出す
  const result = params.get("sennin_link") ?? params.get("sennin_points");
  if (!result) return null;
  const msg = params.get("msg") ?? "";
  if (result === "ok") return msg || "仙人アカウントを連携しました。";
  return msg || "仙人アカウントを連携できませんでした。";
}

const TABS: { id: Tab; label: string; icon: "chat" | "users" | "menu" }[] = [
  { id: "talk", label: "トーク", icon: "chat" },
  { id: "friends", label: "友だち", icon: "users" },
  { id: "more", label: "その他", icon: "menu" }
];

export function Home({ me, onMeChange, onLogout }: { me: Me; onMeChange: (me: Me) => void; onLogout: () => void }) {
  const [list, setList] = useState<Conversation[]>(cachedConversations);
  // 一覧を取り終えたか・メッセージを先読み中のトーク（読み込み表示に使う）
  const [listLoaded, setListLoaded] = useState(false);
  const [loadingIds, setLoadingIds] = useState<Set<string>>(() => new Set());
  // 画面の状態は URL から決める（/home, /friends, /more, /dm/:id, /groupchat/:id, /profile/:id）
  const navigate = useNavigate();
  const location = useLocation();
  const path = location.pathname;
  const chatId = (matchPath("/dm/:id", path) ?? matchPath("/groupchat/:id", path))?.params.id ?? null;
  const viewUser = matchPath("/profile/:id", path)?.params.id ?? null;

  const [selectedId, setSelectedId] = useState<string | null>(chatId);
  const [tab, setTab] = useState<Tab>(() => tabOfPath(path) ?? "talk");
  const [showProfile, setShowProfile] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showOpenChats, setShowOpenChats] = useState(false);
  const [showYouTube, setShowYouTube] = useState(false);
  const [showBoard, setShowBoard] = useState(false);
  const [showStampMarket, setShowStampMarket] = useState(false);
  const [showChristmas, setShowChristmas] = useState(false);
  const [showMemo, setShowMemo] = useState(false);
  const [showNotifyPrompt, setShowNotifyPrompt] = useState(() => shouldAskNotify(me));
  // 仙人アカウントの連携の確認（通知の確認のあとに出す）
  const [senninOn, setSenninOn] = useState(false);
  const [showSenninPrompt, setShowSenninPrompt] = useState(false);
  // 連携の結果（仙人アカウントから戻ったときに、URL の sennin_link を読んで一度だけ出す）
  const [notice, setNotice] = useState<string | null>(() => readSenninLinkNotice());
  const [showAdd, setShowAdd] = useState(false);
  // 管理人に任命されている人だけ、その他タブに「管理人画面」を出す
  const [managerOn, setManagerOn] = useState(false);
  useEffect(() => {
    api<{ manager: boolean }>("/api/admin/manager/me")
      .then((data) => setManagerOn(data.manager))
      .catch(() => setManagerOn(false));
  }, []);
  const openManagerPage = async () => {
    try {
      await api("/api/admin/manager/enter", post());
      window.location.assign("/admin");
    } catch {
      window.alert("管理人画面を開けませんでした。");
    }
  };
  // 友だちが増えた・減ったときに友だち一覧を取り直すための番号
  const [friendsVersion, setFriendsVersion] = useState(0);
  const bumpFriends = () => setFriendsVersion((v) => v + 1);
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    localStorage.getItem("sorachat-theme") === "dark" ? "dark" : "light"
  );
  const timer = useRef(0);
  // チャットの画面が読み込み終わるまで、読み込み表示を出す（時間がかかりすぎたら、そのまま開く）
  const [chatReady, setChatReady] = useState(false);
  const [bootGone, setBootGone] = useState(false);
  useEffect(() => {
    if (listLoaded) setChatReady(true);
  }, [listLoaded]);
  useEffect(() => {
    const limit = window.setTimeout(() => setChatReady(true), 8000);
    return () => window.clearTimeout(limit);
  }, []);
  useEffect(() => {
    if (!chatReady) return;
    const gone = window.setTimeout(() => setBootGone(true), 350);
    return () => window.clearTimeout(gone);
  }, [chatReady]);

  useEffect(() => {
    void fetchSenninEnabled().then(setSenninOn);
  }, []);
  // 通知の確認が終わってから、仙人アカウントの連携を案内する（同時に二つ出さない）
  useEffect(() => {
    if (!senninOn || showNotifyPrompt) return;
    if (shouldAskSenninLink(me, senninOn)) setShowSenninPrompt(true);
  }, [senninOn, showNotifyPrompt, me.sennin, me.senninLinkPromptHidden]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("sorachat-theme", theme);
  }, [theme]);

  // 専用ページを閉じる（開いた元の画面へ戻る。直接開いたときは「その他」へ）
  const closePage = () => {
    if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
    else navigate("/more", { replace: true });
  };

  // URL に合わせてタブと選択中のトークを更新する
  useEffect(() => {
    const next = tabOfPath(path);
    if (next) setTab(next);
    if (chatId) setSelectedId(chatId);
    else if (path === "/home") setSelectedId(null);
  }, [path, chatId]);

  // 「/」は /home へ。通知の旧リンク（/?dm=ID）は /dm/ID へ移す
  useEffect(() => {
    if (path !== "/") return;
    const legacy = new URLSearchParams(location.search).get("dm");
    navigate(legacy ? `/dm/${legacy}` : "/home", { replace: true });
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await api<Conversation[]>("/api/dm/conversations");
      setList(next);
      saveConversations(next);
      setListLoaded(true);
      // 未読のトークから順に、開く前のメッセージを先に保存しておく
      void prefetchMessages(next, {
        start: (id) => setLoadingIds((s) => new Set(s).add(id)),
        done: (id) =>
          setLoadingIds((s) => {
            const copy = new Set(s);
            copy.delete(id);
            return copy;
          })
      });
    } catch {
      return;
    }
  }, []);

  const scheduleRefresh = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(refresh, 400);
  }, [refresh]);

  // 保存済みの一覧が localStorage に無いときは IndexedDB から読む
  useEffect(() => {
    if (list.length) return;
    void loadConversationsDb().then((stored) => {
      if (stored.length) setList((current) => (current.length ? current : stored));
    });
  }, []);

  // AI機能の設定が変わったら一覧を取り直す
  useEffect(() => {
    void refresh();
  }, [me.aiEnabled, refresh]);

  // AI機能がオフになったら、一覧に出さないだけでなく、開いていたsenninaiのトークも閉じる
  const visibleList = list.filter((c) => me.aiEnabled || c.otherId !== SENNIN_BOT_ID);
  useEffect(() => {
    if (me.aiEnabled || !selectedId) return;
    if (list.find((c) => c.id === selectedId)?.otherId === SENNIN_BOT_ID) {
      setSelectedId(null);
      navigate("/home", { replace: true });
    }
  }, [me.aiEnabled, selectedId, list]);

  // 通知を許可済みなら、起動のたびに購読を確かめ直す（端末側の購読が切れていても届くように）
  useEffect(() => {
    if (me.notifyDm) void refreshPush();
  }, [me.id, me.notifyDm]);

  useEffect(() => {
    refresh();
    connectRealtime();
    startDataSync(me.id).catch(() => undefined);
    const off = onDataEvent((event) => {
      if (event.kind === "change") scheduleRefresh();
    });
    const fallback = window.setInterval(refresh, 120_000);
    return () => {
      off();
      window.clearInterval(fallback);
      window.clearTimeout(timer.current);
    };
  }, [me.id]);

  // トークを開く（URL も切り替える。プロフィールから開いたときは履歴に残さず置き換える）
  // 友だちの一覧と画像を先に保存しておく（トーク一覧や新規作成でも、すぐ画像を出せるように）
  useEffect(() => {
    api<Friend[]>("/api/friends")
      .then((next) => {
        saveFriends(next);
        // 自分の画像も残すため、自分を含めて同期する（版が同じなら取りに行かない）
        void syncAvatars([{ id: me.id, hasAvatar: me.hasAvatar, avatarVersion: me.avatarVersion }, ...next], { local: true });
      })
      .catch(() => undefined);
  }, [me.id, friendsVersion]);

  const select = (id: string, options?: { replace?: boolean }) => {
    const isGroup = list.find((c) => c.id === id)?.isGroup ?? false;
    setSelectedId(id);
    setList((current) => current.map((c) => (c.id === id ? { ...c, unread: 0 } : c)));
    navigate(`/${isGroup ? "groupchat" : "dm"}/${id}`, { replace: options?.replace ?? false });
  };

  // プロフィールを閉じる（開いた元の画面へ戻る）
  const closeProfile = () => {
    if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
    else navigate(TAB_PATH[tab], { replace: true });
  };

  // 名前（ユーザー名）からトークを開く。友だちの画面から「トーク」を押したとき
  // 成功したら true を返す（失敗時は呼び出し側で案内を出せるようにする）
  // 連打されても1回だけ要求する（同じ相手への要求が終わるまで、次は待たせる）
  const openingDm = useRef<Promise<boolean> | null>(null);
  const openDmWith = (username: string): Promise<boolean> => {
    if (openingDm.current) return openingDm.current;
    const run = (async (): Promise<boolean> => {
      try {
        const result = await api<{ id: string }>("/api/dm/open", post({ username }));
        setShowAdd(false);
        setTab("talk");
        select(result.id, { replace: Boolean(viewUser) });
        refresh();
        return true;
      } catch {
        return false;
      } finally {
        openingDm.current = null;
      }
    })();
    openingDm.current = run;
    return run;
  };

  // タブを押したら、スマホではトークを閉じて選んだタブの画面に戻る（PCは会話を開いたままにする）
  const pickTab = (next: Tab) => {
    setTab(next);
    if (selectedId && window.matchMedia("(max-width: 759px)").matches) setSelectedId(null);
    navigate(TAB_PATH[next]);
  };

  const totalUnread = list.reduce((sum, c) => sum + c.unread, 0);

  return (
    <div className={`app ${selectedId ? "has-chat" : ""}`}>
      {!bootGone && <ChatBootScreen leaving={chatReady} />}
      <aside className="sidebar">
        <div className="sidebar-body" key={tab}>
          {tab === "talk" && (
            <ConversationList
              list={visibleList}
              selectedId={selectedId}
              onSelect={select}
              onCompose={() => setShowNew(true)}
              loaded={listLoaded}
              loadingIds={loadingIds}
            />
          )}
          {tab === "talk" && getDesign() === "material" && (
            <button className="m3-fab" onClick={() => setShowNew(true)} aria-label="新規トーク">
              <Icon name="compose" size={22} />
              <span>新規トーク</span>
            </button>
          )}
          {tab === "friends" && (
            <FriendsTab
              me={me}
              onOpenMe={() => setShowProfile(true)}
              onOpenMemo={() => setShowMemo(true)}
              onOpenUser={(id) => navigate(`/profile/${id}`)}
              version={friendsVersion}
              onAdd={() => setShowAdd(true)}
            />
          )}
          {tab === "more" && (
            <div className="tab-panel" key="more">
              <header className="tab-head">
                <strong className="tab-title">その他</strong>
                <button className="icon-btn" onClick={() => setShowSettings(true)} aria-label="設定">
                  <Icon name="settings" size={23} />
                </button>
              </header>
              <button className="profile-card" onClick={() => setShowProfile(true)}>
                <Avatar userId={me.id} hasAvatar={me.hasAvatar} name={me.displayName} size={64} />
                <span className="row-text">
                  <strong>{me.displayName}</strong>
                  <small>{me.bio || "ステータスメッセージを設定しよう"}</small>
                </span>
                <Icon name="chevron" size={18} className="chev" />
              </button>
              <ul className="more-list">
                <li>
                  <button onClick={() => setShowProfile(true)}>
                    <span className="option-icon">
                      <Icon name="user" size={20} />
                    </span>
                    プロフィール
                    <Icon name="chevron" size={18} className="chev" />
                  </button>
                </li>
                <li>
                  <button onClick={() => setShowOpenChats(true)}>
                    <span className="option-icon">
                      <Icon name="users" size={20} />
                    </span>
                    オープンチャット
                    <Icon name="chevron" size={18} className="chev" />
                  </button>
                </li>
                <li>
                  <button onClick={() => setShowChristmas(true)}>
                    <span className="option-icon">
                      <Icon name="star" size={20} />
                    </span>
                    クリスマス
                    <Icon name="chevron" size={18} className="chev" />
                  </button>
                </li>
                <li>
                  <button onClick={() => setShowStampMarket(true)}>
                    <span className="option-icon">
                      <Icon name="store" size={20} />
                    </span>
                    スタンプマーケット
                    <Icon name="chevron" size={18} className="chev" />
                  </button>
                </li>
                <li>
                  <button onClick={() => setShowBoard(true)}>
                    <span className="option-icon">
                      <Icon name="file" size={20} />
                    </span>
                    掲示板
                    <Icon name="chevron" size={18} className="chev" />
                  </button>
                </li>
                <li>
                  <button onClick={() => setShowYouTube(true)}>
                    <span className="option-icon">
                      <Icon name="play" size={20} />
                    </span>
                    YouTube
                    <Icon name="chevron" size={18} className="chev" />
                  </button>
                </li>
                {managerOn && (
                  <li>
                    <button onClick={() => void openManagerPage()}>
                      <span className="option-icon">
                        <Icon name="shield" size={20} />
                      </span>
                      管理人画面
                      <Icon name="chevron" size={18} className="chev" />
                    </button>
                  </li>
                )}
                <li>
                  <button onClick={() => setShowSettings(true)}>
                    <span className="option-icon">
                      <Icon name="settings" size={20} />
                    </span>
                    設定
                    <Icon name="chevron" size={18} className="chev" />
                  </button>
                </li>
              </ul>
            </div>
          )}
        </div>

        <nav className="tabbar" aria-label="メニュー">
          {TABS.map((t) => (
            <button
              key={t.id}
              data-tour={`tab-${t.id}`}
              className={`tab-btn ${tab === t.id ? "on" : ""}`}
              aria-current={tab === t.id ? "page" : undefined}
              onClick={() => pickTab(t.id)}
            >
              <span className="tab-icon">
                <Icon name={t.icon} size={24} />
                {t.id === "talk" && totalUnread > 0 && (
                  <span className="tab-badge" key={totalUnread}>
                    {totalUnread > 99 ? "99+" : totalUnread}
                  </span>
                )}
              </span>
              <span className="tab-label">{t.label}</span>
            </button>
          ))}
        </nav>
      </aside>

      <main className="chat-pane">
        {selectedId ? (
          <ChatView
            key={selectedId}
            conversationId={selectedId}
            meId={me.id}
            conversation={list.find((c) => c.id === selectedId) ?? null}
            conversations={list}
            onBack={() => {
              setSelectedId(null);
              navigate("/home");
            }}
            onActivity={scheduleRefresh}
          />
        ) : (
          <div className="empty">
            <div className="empty-mark" aria-hidden="true">
              <Icon name="chat" size={56} />
            </div>
            <p className="empty-title">トークを選んでください</p>
            <p className="muted">友だちとのトークを選ぶか、新規トークを始めましょう。</p>
            <button className="btn-primary" onClick={() => setShowNew(true)}>
              新規トーク
            </button>
          </div>
        )}
      </main>

      {showProfile && (
        <ProfileSheet
          me={me}
          theme={theme}
          onThemeChange={setTheme}
          onClose={() => setShowProfile(false)}
          onChange={onMeChange}
          onLogout={onLogout}
        />
      )}
      {showSettings && (
        <SettingsSheet
          me={me}
          theme={theme}
          onThemeChange={setTheme}
          onChange={onMeChange}
          onClose={() => setShowSettings(false)}
          onLogout={onLogout}
        />
      )}
      {showChristmas && (
        <ChristmasSheet
          onClose={() => setShowChristmas(false)}
          onOpen={(id) => {
            setShowChristmas(false);
            setTab("talk");
            select(id);
            refresh();
          }}
        />
      )}
      {showNew && (
        <NewChatSheet
          onClose={() => setShowNew(false)}
          onOpen={(id) => {
            setShowNew(false);
            setTab("talk");
            select(id);
            refresh();
          }}
        />
      )}
      {showAdd && (
        <AddFriendSheet
          me={me}
          onClose={() => setShowAdd(false)}
          onAdded={bumpFriends}
          onOpenDm={(username) => openDmWith(username)}
        />
      )}
      {viewUser && (
        <UserProfileSheet
          userId={viewUser}
          onClose={closeProfile}
          onMessage={(username) => void openDmWith(username)}
          onFriendsChanged={bumpFriends}
        />
      )}
      {showYouTube && <YouTubeSheet onClose={() => setShowYouTube(false)} />}
      {showBoard && <BoardSheet onClose={() => setShowBoard(false)} />}
      {showStampMarket && <StampMarketSheet senninLinked={me.sennin} onClose={() => setShowStampMarket(false)} />}
      {showMemo && <MemoSheet onClose={() => setShowMemo(false)} />}
      {showOpenChats && (
        <OpenChatSheet
          onClose={() => setShowOpenChats(false)}
          onOpen={(id) => {
            setShowOpenChats(false);
            setTab("talk");
            select(id);
            refresh();
          }}
        />
      )}
      {notice && (
        <div className={getDesign() === "material" ? "m3-snackbar" : "toast"} role="status" aria-live="polite">
          {notice}
        </div>
      )}
      {showSenninPrompt && (
        <SenninLinkPrompt
          onHidden={(next) => {
            onMeChange(next);
            setShowSenninPrompt(false);
          }}
          onLater={() => setShowSenninPrompt(false)}
        />
      )}
      {showNotifyPrompt && (
        <NotifyPrompt
          onEnabled={(next) => {
            onMeChange(next);
            setShowNotifyPrompt(false);
          }}
          onLater={() => {
            try {
              localStorage.setItem(NOTIFY_LATER_KEY, String(Date.now()));
            } catch {
              // 保存できなくても、この画面では閉じる
            }
            setShowNotifyPrompt(false);
          }}
        />
      )}
    </div>
  );
}
