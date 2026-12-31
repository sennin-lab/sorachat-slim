import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ApiError, api, post } from "./api";
import { Icon } from "./Icon";
import { SENNIN_LOGIN_URL } from "./senninLink";
import { ManualIpModal } from "./ManualIpModal";

type Mode = "start" | "register" | "login";

// サーバーと同じ条件（ユーザー名は前後の空白を消して小文字にしてから判定する）
const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
const PASSWORD_MIN = 8;

// 入力欄の左に出す小さなアイコン（ユーザー・鍵）と、パスワードの表示切り替え
const UserGlyph = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
  </svg>
);
const LockGlyph = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <rect x="5" y="11" width="14" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </svg>
);
const EyeGlyph = ({ open }: { open: boolean }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
    {!open && <path d="M3 3l18 18" />}
  </svg>
);

function Field({
  label,
  icon,
  children,
  invalid
}: {
  label: string;
  icon: ReactNode;
  children: ReactNode;
  invalid?: boolean;
}) {
  return (
    <label className="auth-labeled">
      <span className="auth-label">{label}</span>
      <span className={`auth-field${invalid ? " invalid" : ""}`}>
        <span className="auth-field-icon">{icon}</span>
        {children}
      </span>
    </label>
  );
}

export function AuthScreenClassic({ initialError }: { initialError: string | null }) {
  const [mode, setMode] = useState<Mode>("start");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  // IP が取得できなかったときに、手入力を求めるモーダル
  const [ipAsk, setIpAsk] = useState(false);
  const [ipBusy, setIpBusy] = useState(false);
  const [ipError, setIpError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(initialError ?? "");
  const [errorKey, setErrorKey] = useState(0);
  const [busy, setBusy] = useState(false);
  // 仙人アカウントでログインできるか（サーバーの設定がある場合だけ、ボタンを出す）
  const [senninOn, setSenninOn] = useState(false);
  useEffect(() => {
    api<{ sennin: boolean }>("/api/auth/options")
      .then((data) => setSenninOn(Boolean(data.sennin)))
      .catch(() => setSenninOn(false));
  }, []);

  const isRegister = mode === "register";
  const normalizedName = username.trim().toLowerCase();
  const usernameInvalid = username.length > 0 && !USERNAME_RE.test(normalizedName);
  const passwordShort = isRegister && password.length > 0 && password.length < PASSWORD_MIN;
  const ready = normalizedName.length > 0 && password.length > 0 && (!isRegister || (displayName.trim().length > 0 && password.length >= PASSWORD_MIN && !usernameInvalid));

  const fail = (message: string) => {
    setError(message);
    setErrorKey((k) => k + 1);
    setBusy(false);
  };

  // 登録（招待コードがあれば入れる。IP を手入力したときは manualIpValue を付ける）
  const register = async (manualIpValue?: string) => {
    await api(
      "/api/auth/register",
      post({
        username: normalizedName,
        password,
        displayName: displayName.trim(),
        manualIp: manualIpValue
      })
    );
    window.location.replace("/");
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      if (isRegister) {
        await register();
      } else {
        await api("/api/auth/login", post({ username: normalizedName, password }));
        window.location.replace("/");
      }
    } catch (err) {
      // IP が取得できなかったときは、利用者に IP を入力してもらう
      if (err instanceof ApiError && err.code === "ip_required") {
        setBusy(false);
        setIpError("");
        setIpAsk(true);
        return;
      }
      fail(err instanceof ApiError ? err.message : "通信に失敗しました。");
    }
  };

  const submitManualIp = async (ip: string) => {
    setIpBusy(true);
    setIpError("");
    try {
      await register(ip);
    } catch (err) {
      setIpBusy(false);
      const message = err instanceof ApiError ? err.message : "通信に失敗しました。";
      if (err instanceof ApiError && err.code === "ip_required") {
        setIpError(message);
        return;
      }
      setIpAsk(false);
      fail(message);
    }
  };

  if (mode === "start") {
    return (
      <div className="auth welcome">
        <h1 className="welcome-title">
          <span className="welcome-hello">ようこそ</span>
          <span className="welcome-name" aria-label="SoraChatへ">
            {Array.from("SoraChatへ").map((c, i) => (
              <span key={i} aria-hidden="true" style={{ animationDelay: `${0.65 + i * 0.045}s` }}>
                {c}
              </span>
            ))}
          </span>
        </h1>

        <div className="welcome-actions">
          {error && (
            <p className="notice error center auth-error" key={errorKey}>
              {error}
            </p>
          )}
          <button className="btn-primary wide auth-cta" onClick={() => setMode("login")}>
            ログイン
          </button>
          <button className="btn-secondary wide auth-cta" onClick={() => setMode("register")}>
            新規登録
          </button>
          {senninOn && (
            <a className="btn-text welcome-sennin" href={SENNIN_LOGIN_URL}>
              仙人アカウントで続ける
            </a>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="auth auth-v2 auth-form-screen">
      <form className="auth-panel auth-form" key={mode} onSubmit={submit} noValidate>
        <button type="button" className="auth-back" onClick={() => setMode("start")} aria-label="戻る">
          <Icon name="back" size={22} />
        </button>

        <div className="auth-hero compact">
          <h1 className="auth-form-title">{isRegister ? "新規登録" : "ログイン"}</h1>
        </div>

        {senninOn && (
          <a className="auth-sennin" href={SENNIN_LOGIN_URL}>
            <span className="auth-sennin-text">
              <strong>SenninAccountでログイン</strong>
              <small>仙人アカウントでかんたんにはじめられます</small>
            </span>
            <Icon name="chevron" size={20} />
          </a>
        )}
        {senninOn && (
          <div className="divider">
            <span>または</span>
          </div>
        )}
        {isRegister && (
          <Field label="表示名" icon={<UserGlyph />}>
            <input
              className="auth-field-input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={40}
              placeholder="40文字まで"
              autoComplete="nickname"
              autoFocus
            />
          </Field>
        )}


        <Field label="ユーザー名" icon={<UserGlyph />} invalid={usernameInvalid}>
          <input
            className="auth-field-input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="username"
            maxLength={20}
            placeholder="sora_123"
            autoFocus={!isRegister}
          />
        </Field>
        {isRegister && (
          <p className={`auth-hint${usernameInvalid ? " bad" : ""}`}>英小文字・数字・_ の3〜20文字</p>
        )}

        <Field label="パスワード" icon={<LockGlyph />} invalid={passwordShort}>
          <input
            className="auth-field-input"
            type={showPassword ? "text" : "password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={isRegister ? "new-password" : "current-password"}
            maxLength={72}
            placeholder={isRegister ? "8文字以上" : "パスワードを入力"}
          />
          <button
            type="button"
            className="auth-eye"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? "パスワードを隠す" : "パスワードを表示"}
            aria-pressed={showPassword}
          >
            <EyeGlyph open={showPassword} />
          </button>
        </Field>
        {isRegister && (
          <p className={`auth-hint${passwordShort ? " bad" : password.length >= PASSWORD_MIN ? " good" : ""}`}>
            {password.length >= PASSWORD_MIN ? "パスワードの長さはOKです" : `あと${PASSWORD_MIN - password.length}文字以上入力してください`}
          </p>
        )}

        {error && (
          <p className="notice error center auth-error" key={errorKey}>
            {error}
          </p>
        )}

        <button className="btn-primary wide auth-cta auth-submit" disabled={busy || !ready}>
          {busy && <span className="auth-spinner" aria-hidden="true" />}
          {busy ? "送信中…" : isRegister ? "登録する" : "ログイン"}
        </button>

        <div className="auth-switch">
          {isRegister ? "すでにアカウントをお持ちですか？" : "アカウントをお持ちでないですか？"}
          <button type="button" className="btn-text" onClick={() => setMode(isRegister ? "login" : "register")}>
            {isRegister ? "ログイン" : "新規登録"}
          </button>
        </div>
      </form>
      {ipAsk && (
        <ManualIpModal
          title="IPアドレスを入力してください"
          message={"IPアドレスを自動で取得できませんでした。\nブラウザーで「IPアドレス 確認」と検索すると表示されます。表示された数字（例：203.0.113.10）を入力してください。"}
          busy={ipBusy}
          error={ipError}
          confirmLabel="登録する"
          onSubmit={(ip) => void submitManualIp(ip)}
          onCancel={() => {
            setIpAsk(false);
            setIpError("");
          }}
        />
      )}
    </div>
  );
}
