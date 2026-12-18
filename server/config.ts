import "dotenv/config";

const need = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} を設定してください。`);
  return value;
};

// 環境変数を読む。前後の空白・改行や、貼り付けで入った引用符（"..." / '...'）は取り除く。
// （ホスティングの画面に貼ったとき、末尾の改行や引用符が入って、IDやシークレットが合わなくなるのを防ぐ）
const env = (name: string): string => {
  let value = (process.env[name] ?? "").trim();
  if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value[value.length - 1] === value[0]) {
    value = value.slice(1, -1).trim();
  }
  return value;
};

// 仙人アカウントの場所（例: https://account.example.com）。末尾のスラッシュは取り除く
const senninBase = env("SENNIN_BASE_URL").replace(/\/+$/, "");
// 仙人アカウントの API の場所（ポイント・残高）。OAuth の場所とは別に、ここから /api/v1/* を呼ぶ
export const senninApiBase = senninBase;

// 仙人アカウントの各URL。個別の環境変数があればそれを使い、なければ SENNIN_BASE_URL から決める
const senninUrl = (override: string, path: string) => {
  if (override) return override;
  return senninBase ? `${senninBase}${path}` : "";
};

const senninScope = env("SENNIN_SCOPE") || "profile email";

// このアプリ（ソラチャット）自身のURL。仙人アカウントから戻ったあとの飛び先に使う。
// APP_ORIGIN に Google Apps Script のURL（script.google.com/.../exec）が入っていると、戻り先がそこになってしまうため、
// そのときは使わず、リダイレクトURI（このサーバー自身のURL）の origin を使う。
const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
};
const isGoogleScript = (url: string) => {
  try {
    const host = new URL(url).hostname;
    return host === "script.google.com" || host.endsWith(".googleusercontent.com");
  } catch {
    return false;
  }
};
const isLocalOrigin = (origin: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(origin);
const appOrigin = (() => {
  const given = env("APP_ORIGIN").replace(/\/+$/, "");
  if (given && !isGoogleScript(given)) return given;
  const fromRedirect = originOf(env("SENNIN_REDIRECT_URI"));
  if (fromRedirect && !isLocalOrigin(fromRedirect) && !isGoogleScript(fromRedirect)) return fromRedirect;
  return "http://localhost:5173";
})();


export const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || "development",
  appOrigin,
  supabaseUrl: need("SUPABASE_URL"),
  supabaseServiceKey: need("SUPABASE_SERVICE_ROLE_KEY"),
  supabaseAnonKey: need("SUPABASE_ANON_KEY"),
  supabaseJwtSecret: need("SUPABASE_JWT_SECRET"),
  // アイコン画像の保存先（Turso）
  tursoUrl: need("TURSO_DATABASE_URL"),
  tursoAuthToken: need("TURSO_AUTH_TOKEN"),
  // Cloudflare のキャッシュ削除（取り消し・期限切れの画像を、CDN からも消すため）。空なら何もしない
  cloudflareZoneId: env("CLOUDFLARE_ZONE_ID"),
  cloudflareApiToken: env("CLOUDFLARE_API_TOKEN"),
  sennin: {
    clientId: env("SENNIN_CLIENT_ID"),
    clientSecret: env("SENNIN_CLIENT_SECRET"),
    // 空のときは、このアプリの戻り先（/api/auth/sennin/callback）を使う。仙人アカウントに登録したリダイレクトURIと完全一致させること
    redirectUri: env("SENNIN_REDIRECT_URI") || `${appOrigin.replace(/\/+$/, "")}/api/auth/sennin/callback`,
    authorizationUrl: senninUrl(env("SENNIN_AUTHORIZATION_URL"), "/oauth/authorize"),
    tokenUrl: senninUrl(env("SENNIN_TOKEN_URL"), "/oauth/token"),
    userinfoUrl: senninUrl(env("SENNIN_USERINFO_URL"), "/oauth/userinfo"),
    meUrl: senninUrl(env("SENNIN_ME_URL"), "/api/v1/me"),
    scope: senninScope,
    // ログイン（仙人アカウントで続行）で要求する許可
    loginScope: senninScope,
    // ポイント連携で要求する許可。points:write は仙人アカウントの管理者が、このアプリに付与してから使える
    pointsScope: env("SENNIN_POINTS_SCOPE") || "profile points:read points:write",
  },
  // senninai（AIチャット）とクイズの回答元。GROQ_API_KEY があれば Groq を使い、なければ従来の senninai API（SENNIN_AI_URL）を使う
  groq: {
    apiKey: (process.env.GROQ_API_KEY || "").trim(),
    model: (process.env.GROQ_MODEL || "").trim() || "llama-3.3-70b-versatile"
  },
  // senninai（AIチャット）の回答元（UserLocal の senninai API）。既定は作者の公開エンドポイント
  senninAi: {
    baseUrl: (process.env.SENNIN_AI_URL || "https://senninai.hiroki2013403.workers.dev").replace(/\/+$/, "")
  },
  // 管理者パネル（/admin/login）のパスワード。未設定なら管理者ログインは使えません
  adminPassword: process.env.ADMIN_PASSWORD || "",
  // フルアクセス（メッセージ・友だち関係の閲覧）用の暗号鍵。未設定ならフルアクセスログインは使えません
  // 通常の管理者にはこの機能の存在を知らせないこと
  adminFullKey: (process.env.ADMIN_FULL_KEY || "").trim(),
  // メンテナンスモード。MAINTENANCE_MODE=on で有効（変更はサーバーの再起動で反映）
  maintenance: {
    enabled: ["on", "true", "1", "yes"].includes((process.env.MAINTENANCE_MODE || "").trim().toLowerCase()),
    message: process.env.MAINTENANCE_MESSAGE?.trim() || "メンテナンス中ですしばらくお待ちください。"
  },
  vapid: {
    publicKey: process.env.VAPID_PUBLIC_KEY || "",
    privateKey: process.env.VAPID_PRIVATE_KEY || "",
    subject: process.env.VAPID_SUBJECT || "mailto:admin@example.com"
  }
};

// 仙人アカウントの設定で足りないもの（環境変数の名前）を返す。空なら、連携に必要な設定はそろっている
export function missingSenninSettings(): string[] {
  const { clientId, clientSecret, authorizationUrl, tokenUrl, userinfoUrl } = config.sennin;
  const missing: string[] = [];
  if (!clientId) missing.push("SENNIN_CLIENT_ID");
  if (!clientSecret) missing.push("SENNIN_CLIENT_SECRET");
  if (!authorizationUrl) missing.push("SENNIN_AUTHORIZATION_URL（または SENNIN_BASE_URL）");
  if (!tokenUrl) missing.push("SENNIN_TOKEN_URL（または SENNIN_BASE_URL）");
  if (!userinfoUrl) missing.push("SENNIN_USERINFO_URL（または SENNIN_BASE_URL）");
  return missing;
}

// スタンプマーケット（画像は Cloudflare Workers + D1 に保存し、CDN から暗号化したまま配る）
// 空なら、マーケットは「準備中」と表示される（チャットのスタンプは今まで通り使える）
export const stampMarketConfig = {
  // Workers の場所（例: https://sorachat-stamp-market.example.workers.dev）
  workerUrl: env("STAMP_MARKET_WORKER_URL").replace(/\/+$/, ""),
  // Workers と共有する合言葉（Workers 側の INTERNAL_TOKEN と同じ値）
  internalToken: env("STAMP_MARKET_INTERNAL_TOKEN"),
  // 画像を配る CDN の場所（Cloudflare の経由で Workers に届く独自ドメイン）。アプリはここから暗号化された画像を取る
  cdnUrl: env("STAMP_MARKET_CDN_URL").replace(/\/+$/, ""),
  // 販売したとき、販売者に入るポイントの割合（％）。既定は 0（入らない）。決めてから変更してください
  sellerPercent: Math.min(100, Math.max(0, Math.floor(Number(env("STAMP_SELLER_PERCENT") || 0)) || 0))
};
