import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ApiError, post, api } from "./api";
import { Icon } from "./Icon";
import { ManualIpModal } from "./ManualIpModal";
import { SenninButton } from "./SenninButton";
import { fetchSenninEnabled } from "./senninLink";

type Mode = "start" | "register" | "login";

// サーバーと同じ条件（ユーザー名は前後の空白を消して小文字にしてから判定する）
const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
const PASSWORD_MIN = 8;

// ブランドのマーク（吹き出しに Google の 3 色の点）
function BrandMark({ size = 72 }: { size?: number }) {
  return (
    <div className="m3-brand" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 64 64" width={size * 0.62} height={size * 0.62}>
        <path
          fill="#ffffff"
          d="M32 8C17.6 8 6 17.4 6 29c0 6.4 3.4 12.1 8.8 16L12 56l12.2-7.4c2.6.6 5.3.9 7.8.9 14.4 0 26-9.4 26-21S46.4 8 32 8z"
        />
        <circle cx="20" cy="29" r="4" fill="#4285f4" />
        <circle cx="32" cy="29" r="4" fill="#ea4335" />
        <circle cx="44" cy="29" r="4" fill="#34a853" />
      </svg>
    </div>
  );
}

const EyeGlyph = ({ open }: { open: boolean }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
    {!open && <path d="M3 3l18 18" />}
  </svg>
);

// 枠線つきの入力欄。ラベルは入力中・入力済みのとき、枠の上へ浮き上がる（Material のテキストフィールド）
function Field({ label, invalid, trailing, children }: { label: string; invalid?: boolean; trailing?: ReactNode; children: ReactNode }) {
  return (
    <label className={`m3-field${invalid ? " invalid" : ""}`}>
      {children}
      <span className="m3-field-label">{label}</span>
      {trailing}
    </label>
  );
}

export function AuthScreen({ initialError, onShowIntro }: { initialError: string | null; onShowIntro: () => void }) {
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
    void fetchSenninEnabled().then(setSenninOn);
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

  // 登録（IP を手入力したときは manualIpValue を付ける）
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

  // 最初の画面：ブランドと、仙人アカウント・ログイン・新規登録の入口
  if (mode === "start") {
    return (
      <div className="m3-auth">
        <main className="m3-auth-card m3-auth-start">
          <BrandMark size={76} />
          <h1 className="m3-auth-title">SoraChat</h1>
          <p className="m3-auth-sub">話したい人と、つながる場所</p>

          {error && (
            <p className="m3-error" key={errorKey}>
              {error}
            </p>
          )}

          {senninOn && <SenninButton />}
          {senninOn && (
            <p className="m3-or">
              <span>または</span>
            </p>
          )}
          <button className="btn-primary m3-cta" onClick={() => setMode("login")}>
            ログイン
          </button>
          <button className="btn-secondary m3-cta" onClick={() => setMode("register")}>
            新規登録
          </button>
          <button type="button" className="btn-text m3-intro" onClick={onShowIntro}>
            機能紹介を見る
          </button>
        </main>
      </div>
    );
  }

  // ログイン・新規登録の画面（どちらにも仙人アカウントのボタンを出す）
  return (
    <div className="m3-auth">
      <form className="m3-auth-card m3-auth-form" key={mode} onSubmit={submit} noValidate>
        <button type="button" className="icon-btn m3-auth-back" onClick={() => setMode("start")} aria-label="戻る">
          <Icon name="back" size={22} />
        </button>

        <BrandMark size={52} />
        <h1 className="m3-auth-title small">{isRegister ? "アカウントを作成" : "ログイン"}</h1>
        <p className="m3-auth-sub">{isRegister ? "SoraChat で、トークをはじめましょう" : "ユーザー名とパスワードでログイン"}</p>

        {senninOn && <SenninButton />}
        {senninOn && (
          <p className="m3-or">
            <span>または</span>
          </p>
        )}

        {isRegister && (
          <Field label="表示名（40文字まで）">
            <input className="m3-input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={40} placeholder=" " autoComplete="nickname" autoFocus />
          </Field>
        )}

        <Field label="ユーザー名" invalid={usernameInvalid}>
          <input
            className="m3-input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="username"
            maxLength={20}
            placeholder=" "
            autoFocus={!isRegister}
          />
        </Field>
        {isRegister && <p className={`m3-hint${usernameInvalid ? " bad" : ""}`}>英小文字・数字・_ の3〜20文字</p>}

        <Field
          label={isRegister ? "パスワード（8文字以上）" : "パスワード"}
          invalid={passwordShort}
          trailing={
            <button
              type="button"
              className="m3-eye"
              onClick={(e) => {
                e.preventDefault();
                setShowPassword((v) => !v);
              }}
              aria-label={showPassword ? "パスワードを隠す" : "パスワードを表示"}
              aria-pressed={showPassword}
            >
              <EyeGlyph open={showPassword} />
            </button>
          }
        >
          <input
            className="m3-input"
            type={showPassword ? "text" : "password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={isRegister ? "new-password" : "current-password"}
            maxLength={72}
            placeholder=" "
          />
        </Field>
        {isRegister && (
          <p className={`m3-hint${passwordShort ? " bad" : password.length >= PASSWORD_MIN ? " good" : ""}`}>
            {password.length >= PASSWORD_MIN ? "パスワードの長さはOKです" : `あと${PASSWORD_MIN - password.length}文字以上入力してください`}
          </p>
        )}

        {error && (
          <p className="m3-error" key={errorKey}>
            {error}
          </p>
        )}

        <div className="m3-auth-actions">
          <button type="button" className="btn-text" onClick={() => setMode(isRegister ? "login" : "register")}>
            {isRegister ? "ログインする" : "アカウントを作成"}
          </button>
          <button className="btn-primary m3-submit" disabled={busy || !ready}>
            {busy && <span className="m3-spinner" aria-hidden="true" />}
            {busy ? "送信中…" : isRegister ? "登録する" : "次へ"}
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
