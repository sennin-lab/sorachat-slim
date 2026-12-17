import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { config } from "./config.js";
import { banOf, banOfUser, cookieBase, currentUserId, forgetBan, forgetSessionsOf, requireAuth, type BanInfo } from "./auth.js";
import { disconnectUser } from "./hub.js";
import { messageImagePaths, purgeCdnPaths } from "./cdn.js";
import { avatarVersionOf } from "./avatarVersion.js";
import { deleteBlobOrThrow, forgetAvatarPath, isAllowedImage, readImage, removeImage, saveImage, upload } from "./media.js";
import { sb } from "./supabase.js";
import { decryptText, encryptText } from "./crypto.js";
import { normalizeForSearch, snippetOf } from "./messageSearch.js";
import { broadcastList, broadcastToConversation, UUID } from "./messages.js";
import { sendAnnouncement, TEAM_ID } from "./team.js";
import { getMaintenanceSettings, updateMaintenanceSettings } from "./maintenance.js";
import { addIpBan, manualIp, removeIpBan } from "./ipBans.js";
import { normalizeQuestions, surveyInputSchema, type SurveyQuestion, type SurveyRow } from "./surveys.js";

// 管理者パネル専用のAPI。一般の画面からはこの入口を使わない（管理者パスワードでだけ入れる）
export const admin = Router();

export const ADMIN_COOKIE = "sc_admin";
export const ADMIN_FULL_COOKIE = "sc_admin_full";
const ADMIN_MS = 12 * 60 * 60 * 1000;

// 管理人に任せられる機能（フル管理者が任命するときに選ぶ）。
// チャットの閲覧・メッセージ削除は暗号鍵が要るため、管理人には渡せない（フル管理者だけ）
export const ADMIN_PERMS = ["users", "ban", "profile", "news", "maintenance", "survey", "feedback", "appoint", "logout_all"] as const;
export type AdminPerm = (typeof ADMIN_PERMS)[number];
const isPerm = (value: unknown): value is AdminPerm => typeof value === "string" && (ADMIN_PERMS as readonly string[]).includes(value);
// 管理者パスワードでログインした人は、管理人の追加（appoint）以外のすべてを使える（既存の機能はそのまま）
const OWNER_PERMS: AdminPerm[] = ADMIN_PERMS.filter((p) => p !== "appoint");

type AdminCtx = { owner: boolean; userId: string | null; perms: AdminPerm[] };

// ---- 管理者の証明書（署名つきのCookie。サーバー側に保存しない）----
// 形式: 「期限.署名」（管理者パスワードでログイン）／「期限.ユーザーID.署名」（管理人）
const signKey = () => `${config.supabaseJwtSecret}:${config.adminPassword}`;
const sign = (expiresAt: number) => crypto.createHmac("sha256", signKey()).update(`admin:${expiresAt}`).digest("base64url");
const managerSign = (expiresAt: number, userId: string) =>
  crypto.createHmac("sha256", signKey()).update(`admin-manager:${expiresAt}:${userId}`).digest("base64url");

// 強制ログアウトの時刻。これより前に発行された管理者の証明書は使えない（発行時刻 = 期限 − 12時間）
// adminLogoutAfter: 管理者全員（管理人を含む）。ownerLogoutAfter: パスワードでログインした人だけ
let adminLogoutAfter = 0;
let ownerLogoutAfter = 0;
const LOGOUT_ALL_KEY = "admin_logout_after";
const LOGOUT_OWNER_KEY = "admin_owner_logout_after";

async function readLogoutTime(key: string): Promise<number> {
  const { data, error } = await sb.from("sc_system_settings").select("setting_value").eq("setting_key", key).maybeSingle();
  if (error) {
    console.warn("管理者のログイン状態をDBから読み込めませんでした。", error.message);
    return 0;
  }
  const at = Number((data?.setting_value as { at?: unknown } | null)?.at);
  return Number.isFinite(at) && at > 0 ? at : 0;
}

export async function initializeAdminSessionSettings() {
  adminLogoutAfter = await readLogoutTime(LOGOUT_ALL_KEY);
  ownerLogoutAfter = await readLogoutTime(LOGOUT_OWNER_KEY);
}

async function saveLogoutTime(key: string, at: number) {
  const { error } = await sb
    .from("sc_system_settings")
    .upsert({ setting_key: key, setting_value: { at }, updated_at: new Date(at).toISOString() }, { onConflict: "setting_key" });
  if (error) throw new Error("強制ログアウトを保存できませんでした。SupabaseのSQLを適用してください。");
}

const ownerToken = (issuedAt: number) => {
  const expiresAt = issuedAt + ADMIN_MS;
  return `${expiresAt}.${sign(expiresAt)}`;
};
const managerToken = (userId: string, issuedAt: number) => {
  const expiresAt = issuedAt + ADMIN_MS;
  return `${expiresAt}.${userId}.${managerSign(expiresAt, userId)}`;
};
const makeToken = () => ownerToken(Date.now());

const sameSignature = (expected: string, given: string) => {
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// Cookie の証明書を読む。管理者パスワードなら userId は null、管理人なら userId あり。無効なら null
function readAdminToken(token: unknown): { userId: string | null } | null {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2 && parts.length !== 3) return null;
  const expiresAt = Number(parts[0]);
  const userId = parts.length === 3 ? parts[1] : null;
  const signature = parts[parts.length - 1];
  if (!signature || !Number.isFinite(expiresAt) || expiresAt < Date.now()) return null;
  if (userId !== null && !UUID.test(userId)) return null;
  const expected = userId === null ? sign(expiresAt) : managerSign(expiresAt, userId);
  if (!sameSignature(expected, signature)) return null;
  const issuedAt = expiresAt - ADMIN_MS;
  if (issuedAt < adminLogoutAfter) return null;
  if (userId === null && issuedAt < ownerLogoutAfter) return null;
  return { userId };
}

// ---- フルアクセス（メッセージ・友だち関係の閲覧）用の証明書 ----
// 通常の管理者パスワードとは別の暗号鍵（ADMIN_FULL_KEY）。通常管理者には存在を知らせない
const fullSignKey = () => `${config.supabaseJwtSecret}:full:${config.adminFullKey}`;
const fullSign = (expiresAt: number) => crypto.createHmac("sha256", fullSignKey()).update(`admin-full:${expiresAt}`).digest("base64url");

function makeFullToken() {
  const expiresAt = Date.now() + ADMIN_MS;
  return `${expiresAt}.${fullSign(expiresAt)}`;
}

function validFullToken(token: unknown) {
  if (typeof token !== "string" || !config.adminFullKey) return false;
  const [expRaw, signature] = token.split(".");
  const expiresAt = Number(expRaw);
  if (!signature || !Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;
  const expected = Buffer.from(fullSign(expiresAt));
  const given = Buffer.from(signature);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

const sha = (value: string) => crypto.createHash("sha256").update(value).digest();
const passwordMatches = (input: string) => {
  if (!config.adminPassword) return false;
  const a = sha(input);
  const b = sha(config.adminPassword);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const fullKeyMatches = (input: string) => {
  if (!config.adminFullKey) return false;
  const a = sha(input);
  const b = sha(config.adminFullKey);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// 管理者ログインの試行回数制限（15分に10回まで）
const attempts = new Map<string, { count: number; resetAt: number }>();
function loginLimit(req: Request, res: Response, next: NextFunction) {
  const key = req.ip ?? "unknown";
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt < now) {
    attempts.set(key, { count: 1, resetAt: now + 15 * 60_000 });
    next();
    return;
  }
  entry.count += 1;
  if (entry.count > 10) {
    res.status(429).json({ error: "試行回数が多すぎます。しばらく待ってから再度お試しください。" });
    return;
  }
  next();
}

// 管理人の権限を DB から読む（取り消しや権限変更がすぐ効くように、毎回読む）。管理人でなければ null
async function managerPerms(userId: string): Promise<AdminPerm[] | null> {
  const { data, error } = await sb.from("sc_admin_managers").select("permissions").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return ((data.permissions ?? []) as unknown[]).filter(isPerm);
}

export async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  try {
    const claim = readAdminToken(req.cookies?.[ADMIN_COOKIE]);
    if (!claim) {
      res.status(401).json({ error: "管理者としてログインしてください。" });
      return;
    }
    if (claim.userId === null) {
      const ctx: AdminCtx = { owner: true, userId: null, perms: OWNER_PERMS };
      res.locals.admin = ctx;
      next();
      return;
    }
    // 管理人は、任命が取り消されていないか・利用停止になっていないかを確かめる
    const perms = await managerPerms(claim.userId);
    const ban = perms ? await banOfUser(claim.userId) : null;
    if (!perms || ban) {
      res.status(401).json({ error: "管理者としてログインしてください。" });
      return;
    }
    const ctx: AdminCtx = { owner: false, userId: claim.userId, perms };
    res.locals.admin = ctx;
    next();
  } catch (error) {
    next(error);
  }
}

/** 機能ごとの権限。管理者パスワードの人はすべて使える。管理人は任命時に選んだものだけ */
export function requirePerm(...keys: AdminPerm[]) {
  return (_req: Request, res: Response, next: NextFunction) => {
    const ctx = res.locals.admin as AdminCtx | undefined;
    if (ctx && (ctx.owner || keys.some((key) => ctx.perms.includes(key)))) {
      next();
      return;
    }
    res.status(403).json({ error: "この操作は権限がありません。フル管理者に確認してください。" });
  };
}

/** 管理人の追加。フル管理者はいつでも、管理人は「管理人を追加する」を持つ人だけ */
function requireAppointer(req: Request, res: Response, next: NextFunction) {
  const ctx = res.locals.admin as AdminCtx | undefined;
  if (hasFullAccess(req) || (ctx && !ctx.owner && ctx.perms.includes("appoint"))) {
    next();
    return;
  }
  res.status(403).json({ error: "管理人を追加する権限がありません。" });
}

/** フルアクセス必須。通常管理者でもメッセージ・友だち関係は見られない */
export function requireFullAccess(req: Request, res: Response, next: NextFunction) {
  if (!validFullToken(req.cookies?.[ADMIN_FULL_COOKIE])) {
    res.status(401).json({ error: "暗号鍵を入力してください。" });
    return;
  }
  next();
}

function hasFullAccess(req: Request) {
  return validFullToken(req.cookies?.[ADMIN_FULL_COOKIE]);
}

const idParam = (req: Request, res: Response): string | null => {
  const id = String(req.params.id);
  if (!UUID.test(id)) {
    res.status(404).json({ error: "見つかりません。" });
    return null;
  }
  return id;
};

// ---- ログイン・ログアウト（管理者ログインは認証の前に置く）----
admin.post("/admin/login", loginLimit, (req, res) => {
  if (!config.adminPassword) {
    res.status(503).json({ error: "管理者ログインは設定されていません。ADMIN_PASSWORD を設定してください。" });
    return;
  }
  const parsed = z.object({ password: z.string().min(1).max(200) }).safeParse(req.body);
  if (!parsed.success || !passwordMatches(parsed.data.password)) {
    res.status(401).json({ error: "パスワードが違います。" });
    return;
  }
  res.cookie(ADMIN_COOKIE, makeToken(), { ...cookieBase, sameSite: "strict", maxAge: ADMIN_MS });
  res.json({ ok: true });
});

admin.post("/admin/logout", (_req, res) => {
  res.clearCookie(ADMIN_COOKIE, cookieBase);
  res.json({ ok: true });
});

// ---- フルアクセスログイン（暗号鍵）。通常の管理者画面からはリンクしない ----
admin.post("/admin/full/login", loginLimit, (req, res) => {
  if (!config.adminFullKey) {
    res.status(503).json({ error: "この機能は利用できません。" });
    return;
  }
  const parsed = z.object({ key: z.string().min(1).max(500) }).safeParse(req.body);
  if (!parsed.success || !fullKeyMatches(parsed.data.key)) {
    res.status(401).json({ error: "暗号鍵が違います。" });
    return;
  }
  res.cookie(ADMIN_FULL_COOKIE, makeFullToken(), { ...cookieBase, sameSite: "strict", maxAge: ADMIN_MS });
  res.json({ ok: true });
});

admin.post("/admin/full/logout", (_req, res) => {
  res.clearCookie(ADMIN_FULL_COOKIE, cookieBase);
  res.json({ ok: true });
});

admin.get("/admin/full/session", (req, res) => {
  if (!validFullToken(req.cookies?.[ADMIN_FULL_COOKIE])) {
    res.status(401).json({ error: "暗号鍵を入力してください。" });
    return;
  }
  res.json({ ok: true });
});

// ---- 管理人の入口（その他タブから。利用者としてログインしていて、管理人に任命されている人だけ）----
// 利用者のログインで確かめて、管理者の証明書（管理人用）を Cookie に入れる。ここは管理者の画面の外にある
admin.get("/admin/manager/me", requireAuth, async (_req, res) => {
  const perms = await managerPerms(currentUserId(res));
  res.set("Cache-Control", "no-store").json({ manager: perms !== null, permissions: perms ?? [] });
});

admin.post("/admin/manager/enter", requireAuth, async (_req, res) => {
  const userId = currentUserId(res);
  const perms = await managerPerms(userId);
  if (!perms) {
    res.status(403).json({ error: "管理人に任命されていません。" });
    return;
  }
  res.cookie(ADMIN_COOKIE, managerToken(userId, Date.now()), { ...cookieBase, sameSite: "strict", maxAge: ADMIN_MS });
  res.json({ ok: true });
});

// ここから下は管理者だけ
admin.use("/admin", requireAdmin);

admin.get("/admin/session", (_req, res) => {
  const ctx = res.locals.admin as AdminCtx;
  res.json({ ok: true, manager: !ctx.owner, permissions: ctx.perms });
});

// ---- 管理人（フル管理者が任命する。機能ごとに使える範囲を決める）----
const permsSchema = z.array(z.enum(ADMIN_PERMS)).max(ADMIN_PERMS.length);
const appointSchema = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,20}$/),
  permissions: permsSchema
});

// 管理人の一覧（誰が任命したか・どの権限があるか）
admin.get("/admin/managers", requireAppointer, async (_req, res) => {
  const { data, error } = await sb
    .from("sc_admin_managers")
    .select("user_id, permissions, appointed_by, created_at")
    .order("created_at", { ascending: true });
  if (error) throw error;
  const rows = (data ?? []) as { user_id: string; permissions: string[] | null; appointed_by: string | null; created_at: string }[];
  const ids = [...new Set(rows.flatMap((r) => (r.appointed_by ? [r.user_id, r.appointed_by] : [r.user_id])))];
  const names = new Map<string, { username: string; displayName: string }>();
  if (ids.length) {
    const { data: users, error: usersError } = await sb.from("sc_users").select("id, username, display_name").in("id", ids);
    if (usersError) throw usersError;
    for (const u of (users ?? []) as { id: string; username: string; display_name: string }[]) {
      names.set(u.id, { username: u.username, displayName: u.display_name });
    }
  }
  res.set("Cache-Control", "no-store").json(
    rows.map((r) => ({
      userId: r.user_id,
      username: names.get(r.user_id)?.username ?? "",
      displayName: names.get(r.user_id)?.displayName ?? "不明",
      permissions: (r.permissions ?? []).filter(isPerm),
      appointedBy: r.appointed_by === null ? "フル管理者" : names.get(r.appointed_by)?.displayName ?? "不明",
      createdAt: r.created_at
    }))
  );
});

// 管理人を追加する。フル管理者は好きな権限を渡せる。管理人は自分が持つ権限の範囲だけ渡せる
admin.post("/admin/managers", requireAppointer, async (req, res) => {
  const parsed = appointSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "ユーザー名と権限を確かめてください。" });
    return;
  }
  const ctx = res.locals.admin as AdminCtx;
  const full = hasFullAccess(req);
  const perms = [...new Set(parsed.data.permissions)];
  if (!full && perms.some((p) => !ctx.perms.includes(p))) {
    res.status(403).json({ error: "自分が持っていない権限は渡せません。" });
    return;
  }
  const { data: target, error } = await sb.from("sc_users").select("id, is_bot").eq("username", parsed.data.username).maybeSingle();
  if (error) throw error;
  if (!target || target.is_bot || target.id === TEAM_ID) {
    res.status(404).json({ error: "そのユーザーは見つかりません。" });
    return;
  }
  if (target.id === ctx.userId) {
    res.status(400).json({ error: "自分自身は任命できません。" });
    return;
  }
  const { error: insertError } = await sb.from("sc_admin_managers").insert({
    user_id: target.id,
    permissions: perms,
    appointed_by: full ? null : ctx.userId
  });
  if (insertError) {
    if (insertError.code === "23505") {
      res.status(409).json({ error: "すでに管理人に任命されています。" });
      return;
    }
    throw insertError;
  }
  res.status(201).json({ ok: true });
});

// 権限の変更・取り消しはフル管理者だけ
admin.patch("/admin/managers/:userId", requireFullAccess, async (req, res) => {
  const id = String(req.params.userId);
  const parsed = z.object({ permissions: permsSchema }).safeParse(req.body);
  if (!UUID.test(id) || !parsed.success) {
    res.status(400).json({ error: "権限の指定が正しくありません。" });
    return;
  }
  const { data, error } = await sb
    .from("sc_admin_managers")
    .update({ permissions: [...new Set(parsed.data.permissions)], updated_at: new Date().toISOString() })
    .eq("user_id", id)
    .select("user_id")
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    res.status(404).json({ error: "管理人が見つかりません。" });
    return;
  }
  res.json({ ok: true });
});

admin.delete("/admin/managers/:userId", requireFullAccess, async (req, res) => {
  const id = String(req.params.userId);
  if (!UUID.test(id)) {
    res.status(404).json({ error: "管理人が見つかりません。" });
    return;
  }
  const { error } = await sb.from("sc_admin_managers").delete().eq("user_id", id);
  if (error) throw error;
  res.json({ ok: true });
});

// 管理者（管理人を含む）を全員一斉ログアウトさせる。操作した本人のログインは残す
admin.post("/admin/logout-all", requirePerm("logout_all"), async (_req, res) => {
  const at = Date.now();
  await saveLogoutTime(LOGOUT_ALL_KEY, at);
  adminLogoutAfter = at;
  const ctx = res.locals.admin as AdminCtx;
  const token = ctx.userId ? managerToken(ctx.userId, at) : ownerToken(at);
  res.cookie(ADMIN_COOKIE, token, { ...cookieBase, sameSite: "strict", maxAge: ADMIN_MS });
  res.json({ ok: true });
});

// パスワードでログインした管理者だけを強制ログアウトする（フル管理者だけ。管理人は対象外）。
// 操作したフル管理者本人がパスワードでログインしていれば、そのログインは残す
admin.post("/admin/logout-owners", requireFullAccess, async (_req, res) => {
  const at = Date.now();
  await saveLogoutTime(LOGOUT_OWNER_KEY, at);
  ownerLogoutAfter = at;
  const ctx = res.locals.admin as AdminCtx;
  if (ctx.owner) res.cookie(ADMIN_COOKIE, ownerToken(at), { ...cookieBase, sameSite: "strict", maxAge: ADMIN_MS });
  res.json({ ok: true });
});

// ---- メンテナンスモード ----
admin.get("/admin/maintenance", requirePerm("maintenance"), (_req, res) => {
  res.set("Cache-Control", "no-store").json(getMaintenanceSettings());
});

admin.put("/admin/maintenance", requirePerm("maintenance"), async (req, res) => {
  const parsed = z.object({ enabled: z.boolean(), message: z.string().trim().max(500).optional() }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "設定内容が正しくありません。" }); return; }
  try {
    const settings = await updateMaintenanceSettings(parsed.data.enabled, parsed.data.message ?? getMaintenanceSettings().message);
    res.set("Cache-Control", "no-store").json({ ok: true, ...settings });
  } catch (error) {
    console.error("メンテナンス設定の保存に失敗しました", error);
    res.status(500).json({ error: error instanceof Error ? error.message : "設定を保存できませんでした。" });
  }
});

// ---- ユーザー ----
const USER_COLUMNS = "id, username, display_name, bio, contact, profile_url, avatar_path, sennin_id, cover_theme, created_at, banned_at, banned_until, ban_reason";

type UserRow = {
  id: string;
  username: string;
  display_name: string;
  bio: string;
  contact: string | null;
  profile_url: string | null;
  avatar_path: string | null;
  sennin_id: string | null;
  cover_theme: string | null;
  created_at: string;
  banned_at: string | null;
  banned_until: string | null;
  ban_reason: string | null;
};

// 利用停止は「期限が過ぎていないもの」だけ有効。ban が null なら利用中
const userSummary = (u: UserRow) => ({
  id: u.id,
  username: u.username,
  displayName: u.display_name,
  hasAvatar: Boolean(u.avatar_path),
  sennin: Boolean(u.sennin_id),
  createdAt: u.created_at,
  ban: banOf(u) as BanInfo | null
});

admin.get("/admin/users", requirePerm("users"), async (req, res) => {
  // 検索語の記号は取り除く（検索条件の書式を壊さないため）
  const q = String(req.query.q ?? "").trim().replace(/[^\p{L}\p{N}_ -]/gu, "").slice(0, 40);
  let query = sb.from("sc_users").select(USER_COLUMNS).order("created_at", { ascending: false }).limit(200);
  if (q) query = query.or(`username.ilike.%${q}%,display_name.ilike.%${q}%`);
  const { data, error } = await query;
  if (error) throw error;
  res.json(((data ?? []) as UserRow[]).map(userSummary));
});

admin.get("/admin/users/:id", requirePerm("users", "ban", "profile"), async (req, res) => {
  const id = idParam(req, res);
  if (!id) return;
  const { data: user, error } = await sb
    .from("sc_users")
    .select(`${USER_COLUMNS}, signup_ip, last_ip`)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!user) {
    res.status(404).json({ error: "ユーザーが見つかりません。" });
    return;
  }
  // 友だち・参加チャットはフルアクセス時のみ返す（通常管理者には見せない）
  const full = hasFullAccess(req);
  let friends: UserRow[] = [];
  let conversations: Awaited<ReturnType<typeof loadSummaries>> = [];
  if (full) {
    const { data: friendRows, error: friendError } = await sb.from("sc_friends").select("friend_id").eq("user_id", id);
    if (friendError) throw friendError;
    const friendIds = (friendRows ?? []).map((row: { friend_id: string }) => row.friend_id);
    if (friendIds.length) {
      const { data, error: usersError } = await sb.from("sc_users").select(USER_COLUMNS).in("id", friendIds);
      if (usersError) throw usersError;
      friends = (data ?? []) as UserRow[];
    }
    const { data: memberRows, error: memberError } = await sb.from("sc_members").select("conversation_id").eq("user_id", id);
    if (memberError) throw memberError;
    conversations = await loadSummaries((memberRows ?? []).map((row: { conversation_id: string }) => row.conversation_id));
  }
  res.json({
    ...userSummary(user as UserRow),
    bio: user.bio,
    contact: user.contact ?? "",
    profileUrl: user.profile_url ?? "",
    coverTheme: user.cover_theme ?? "green",
    // IP（取得できていないときは null。管理者が手入力で BAN することもできる）
    signupIp: (user.signup_ip as string | null) ?? null,
    lastIp: (user.last_ip as string | null) ?? null,
    // フルアクセスでないときは空配列のみ（フィールド自体は残すが中身は出さない）
    friends: full ? friends.map(userSummary) : [],
    conversations: full ? conversations : []
  });
});

admin.get("/admin/users/:id/avatar", requirePerm("users", "ban", "profile"), async (req, res) => {
  const id = idParam(req, res);
  if (!id) return;
  const { data } = await sb.from("sc_users").select("avatar_path").eq("id", id).maybeSingle();
  const image = data?.avatar_path ? await readImage(data.avatar_path) : null;
  if (!image) {
    res.status(404).end();
    return;
  }
  res.setHeader("content-type", image.type);
  res.setHeader("cache-control", "private, no-cache");
  res.send(image.buffer);
});

// 利用停止の期間。permanent なら永久、そうでなければ amount × unit のあいだ
const UNIT_MS = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 } as const;
const MAX_BAN_MS = 10 * 365 * 86_400_000;
const banSchema = z.object({
  permanent: z.boolean(),
  amount: z.number().int().min(1).max(100_000).optional(),
  unit: z.enum(["minutes", "hours", "days"]).optional(),
  reason: z.string().trim().max(200).optional()
});

// BAN: 期間つき・永久から選ぶ。セッションは残し、利用者の画面に「利用停止」と期限を出す（ログアウトはできない）
admin.post("/admin/users/:id/ban", requirePerm("ban"), async (req, res) => {
  const id = idParam(req, res);
  if (!id) return;
  const parsed = banSchema.safeParse(req.body);
  if (!parsed.success || (!parsed.data.permanent && (!parsed.data.amount || !parsed.data.unit))) {
    res.status(400).json({ error: "利用停止の期間を入力してください。" });
    return;
  }
  const now = Date.now();
  let bannedUntil: string | null = null;
  if (!parsed.data.permanent) {
    const ms = parsed.data.amount! * UNIT_MS[parsed.data.unit!];
    if (ms > MAX_BAN_MS) {
      res.status(400).json({ error: "期間は10年までにしてください。" });
      return;
    }
    bannedUntil = new Date(now + ms).toISOString();
  }
  const bannedAt = new Date(now).toISOString();
  const banReason = parsed.data.reason ? parsed.data.reason : null;
  const { data, error } = await sb
    .from("sc_users")
    .update({ banned_at: bannedAt, banned_until: bannedUntil, ban_reason: banReason })
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    res.status(404).json({ error: "ユーザーが見つかりません。" });
    return;
  }
  forgetBan(id);
  // 開いている接続は閉じる（利用者の画面が利用停止の表示に切り替わる）
  disconnectUser(id);
  res.json({ ok: true, ban: banOf({ banned_at: bannedAt, banned_until: bannedUntil, ban_reason: banReason }) });
});

admin.post("/admin/users/:id/unban", requirePerm("ban"), async (req, res) => {
  const id = idParam(req, res);
  if (!id) return;
  const { error } = await sb.from("sc_users").update({ banned_at: null, banned_until: null, ban_reason: null }).eq("id", id);
  if (error) throw error;
  forgetBan(id);
  res.json({ ok: true });
});

// ---- IP BAN ----
const ipSchema = z.object({ ip: z.string().trim().max(64), reason: z.string().trim().max(200).optional() });

admin.get("/admin/ip-bans", requirePerm("ban"), async (_req, res) => {
  const { data, error } = await sb.from("sc_ip_bans").select("ip, reason, created_at").order("created_at", { ascending: false });
  if (error) throw error;
  res.json(
    (data ?? []).map((row: { ip: string; reason: string | null; created_at: string }) => ({
      ip: row.ip,
      reason: row.reason,
      createdAt: row.created_at
    }))
  );
});

// IP を手入力して BAN する（IP が取得できなかった人や、既知の IP を止めるとき）
admin.post("/admin/ip-bans", requirePerm("ban"), async (req, res) => {
  const parsed = ipSchema.safeParse(req.body);
  const ip = parsed.success ? manualIp(parsed.data.ip) : null;
  if (!ip) {
    res.status(400).json({ error: "IPアドレスの形式が正しくありません（例: 203.0.113.10 / 2001:db8::1）。" });
    return;
  }
  await addIpBan(ip, parsed.success && parsed.data.reason ? parsed.data.reason : null);
  res.json({ ok: true, ip });
});

admin.delete("/admin/ip-bans/:ip", requirePerm("ban"), async (req, res) => {
  const ip = manualIp(req.params.ip);
  if (!ip) {
    res.status(400).json({ error: "IPアドレスの形式が正しくありません。" });
    return;
  }
  await removeIpBan(ip);
  res.json({ ok: true });
});

// ユーザーの IP を BAN する。source: last（最後のログイン）/ signup（登録時）/ manual（手入力）
const userIpSchema = z.object({
  source: z.enum(["last", "signup", "manual"]),
  ip: z.string().trim().max(64).optional(),
  reason: z.string().trim().max(200).optional()
});

admin.post("/admin/users/:id/ip-ban", requirePerm("ban"), async (req, res) => {
  const id = idParam(req, res);
  if (!id) return;
  const parsed = userIpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "IPの指定が正しくありません。" });
    return;
  }
  let ip: string | null = null;
  if (parsed.data.source === "manual") {
    ip = manualIp(parsed.data.ip);
    if (!ip) {
      res.status(400).json({ error: "IPアドレスの形式が正しくありません（例: 203.0.113.10 / 2001:db8::1）。" });
      return;
    }
  } else {
    const { data, error } = await sb.from("sc_users").select("signup_ip, last_ip").eq("id", id).maybeSingle();
    if (error) throw error;
    if (!data) {
      res.status(404).json({ error: "ユーザーが見つかりません。" });
      return;
    }
    ip = manualIp(parsed.data.source === "last" ? data.last_ip : data.signup_ip);
  }
  if (!ip) {
    // 取得できていないときは、管理者に IP の手入力を求める（画面のモーダルで source: "manual" を送る）
    res.status(422).json({ code: "ip_unknown", error: "このユーザーのIPアドレスは記録されていません。IPアドレスを手入力してください。" });
    return;
  }
  await addIpBan(ip, parsed.data.reason ? parsed.data.reason : null);
  res.json({ ok: true, ip });
});

// アイコン画像の設定・削除（管理者が不適切な画像を外したり、差し替えたりできる）
admin.post("/admin/users/:id/avatar", requirePerm("profile"), upload.single("file"), async (req, res) => {
  const id = idParam(req, res);
  if (!id) return;
  if (!isAllowedImage(req.file)) {
    res.status(415).json({ error: "JPEG・PNG・WebP・GIF の画像を選んでください。" });
    return;
  }
  const { data: user, error: readError } = await sb.from("sc_users").select("avatar_path").eq("id", id).maybeSingle();
  if (readError) throw readError;
  if (!user) {
    res.status(404).json({ error: "ユーザーが見つかりません。" });
    return;
  }
  const path = await saveImage(req.file!, `avatars/${id}`);
  const { error } = await sb.from("sc_users").update({ avatar_path: path }).eq("id", id);
  forgetAvatarPath(`user:${id}`);
  if (error) throw error;
  await removeImage(user.avatar_path ?? null);
  res.json({ ok: true, hasAvatar: true });
});

admin.delete("/admin/users/:id/avatar", requirePerm("profile"), async (req, res) => {
  const id = idParam(req, res);
  if (!id) return;
  const { data: user, error: readError } = await sb.from("sc_users").select("avatar_path").eq("id", id).maybeSingle();
  if (readError) throw readError;
  if (!user) {
    res.status(404).json({ error: "ユーザーが見つかりません。" });
    return;
  }
  const { error } = await sb.from("sc_users").update({ avatar_path: null }).eq("id", id);
  forgetAvatarPath(`user:${id}`);
  if (error) throw error;
  await removeImage(user.avatar_path ?? null);
  res.json({ ok: true, hasAvatar: false });
});

// 管理者は、誰とでも友だちにできる（相手の承認は不要。相互に1行ずつ保存する）
admin.post("/admin/users/:id/friends", requirePerm("profile"), async (req, res) => {
  const id = idParam(req, res);
  if (!id) return;
  const parsed = z.object({ username: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,20}$/) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "ユーザー名を入力してください。" });
    return;
  }
  const { data: other, error } = await sb.from("sc_users").select(USER_COLUMNS).eq("username", parsed.data.username).maybeSingle();
  if (error) throw error;
  if (!other) {
    res.status(404).json({ error: "そのユーザーは見つかりません。" });
    return;
  }
  if (other.id === id) {
    res.status(400).json({ error: "同じユーザー同士は友だちにできません。" });
    return;
  }
  const { error: upsertError } = await sb.from("sc_friends").upsert(
    [
      { user_id: id, friend_id: other.id },
      { user_id: other.id, friend_id: id }
    ],
    { onConflict: "user_id,friend_id", ignoreDuplicates: true }
  );
  if (upsertError) throw upsertError;
  res.status(201).json(userSummary(other as UserRow));
});

// ---- パスワードの再設定（今のパスワードは保存されていない＝見られない。新しく設定する）----
const passwordSchema = z.object({
  password: z.string().min(8, "パスワードは8文字以上にしてください。").max(72, "パスワードは72文字以内にしてください。")
});

admin.post("/admin/users/:id/password", requirePerm("profile"), async (req, res) => {
  const id = idParam(req, res);
  if (!id) return;
  const parsed = passwordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  const { data, error } = await sb.rpc("sc_set_password", { p_user_id: id, p_password: parsed.data.password });
  if (error) throw error;
  if (!data) {
    res.status(404).json({ error: "ユーザーが見つかりません。" });
    return;
  }
  // 今のログインは全て切る（新しいパスワードで入り直してもらう）
  forgetSessionsOf(id);
  const { error: sessionError } = await sb.from("sc_sessions").delete().eq("user_id", id);
  if (sessionError) throw sessionError;
  disconnectUser(id);
  res.json({ ok: true });
});

// ---- メッセージの削除（フルアクセス必須。取り消し表示も残さずトークから消す）----
const PREVIEW_LABEL: Record<string, string> = { contact: "連絡先", poll: "投票", game: "ミニゲーム" };

async function refreshLastPreview(conversationId: string, deletedAt: string) {
  // 削除したのが一番新しいメッセージだった場合、一覧に出す最後の文を残っているものに直す
  const { data: latest, error } = await sb
    .from("sc_messages")
    .select("kind, body, sender_id, created_at")
    .eq("conversation_id", conversationId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!latest) return;
  const text = latest.kind === "text" || latest.kind === "system" ? decryptText(latest.body) ?? "" : PREVIEW_LABEL[latest.kind] ?? "";
  await sb
    .from("sc_conversations")
    .update({ last_message_at: latest.created_at, last_sender_id: latest.sender_id, last_preview: encryptText(text.slice(0, 80)) })
    .eq("id", conversationId)
    .eq("last_message_at", deletedAt);
}

admin.delete("/admin/messages/:id", requireFullAccess, async (req, res) => {
  const id = idParam(req, res);
  if (!id) return;
  const { data: msg, error: readError } = await sb
    .from("sc_messages")
    .select("id, conversation_id, created_at, kind, body")
    .eq("id", id)
    .maybeSingle();
  if (readError) throw readError;
  if (!msg) {
    res.status(404).json({ error: "メッセージが見つかりません。" });
    return;
  }
  // 行を消す（リアクション・投票・ミニゲームなどは一緒に消える）
  const { error } = await sb.from("sc_messages").delete().eq("id", id);
  if (error) throw error;
  if (msg.kind === "image" && msg.body) {
    await removeImage(decryptText(msg.body as string));
    await purgeCdnPaths(messageImagePaths(id));
  }
  await refreshLastPreview(msg.conversation_id as string, msg.created_at as string);
  await broadcastToConversation(msg.conversation_id as string, { type: "message_removed", conversationId: msg.conversation_id, id });
  await broadcastList(msg.conversation_id as string);
  res.json({ ok: true });
});

// ---- チャット履歴のキーワード検索（フルアクセス必須）----
// 本文は暗号化して保存しているので、SQLでは探せない。新しいものから順に読んで復号し、一致したものを返す。
// 1回の検索で読む件数には上限がある。上限に当たったら nextBefore を渡して続きから探す（null なら最後まで読んだ）
const SEARCH_PAGE = 1000;
const SEARCH_SCAN_MAX = 20000;
const SEARCH_HITS = 30;

admin.get("/admin/messages/search", requireFullAccess, async (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (!q || q.length > 100) {
    res.status(400).json({ error: "キーワードは1〜100文字で入れてください。" });
    return;
  }
  const needle = normalizeForSearch(q);
  const conversationId = typeof req.query.conversationId === "string" && req.query.conversationId ? req.query.conversationId : null;
  if (conversationId !== null && !UUID.test(conversationId)) {
    res.status(400).json({ error: "チャットの指定が正しくありません。" });
    return;
  }
  const beforeRaw = typeof req.query.before === "string" ? req.query.before : null;
  const before = beforeRaw ? new Date(beforeRaw) : null;
  if (before && Number.isNaN(before.getTime())) {
    res.status(400).json({ error: "日時の指定が正しくありません。" });
    return;
  }

  const found: { id: string; conversation_id: string; sender_id: string; created_at: string; snippet: string }[] = [];
  let scanned = 0;
  let nextBefore: string | null = null;
  let cursor: string | null = before ? before.toISOString() : null;
  scan: while (true) {
    let query = sb
      .from("sc_messages")
      .select("id, conversation_id, sender_id, body, created_at")
      .eq("kind", "text")
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(SEARCH_PAGE);
    if (conversationId) query = query.eq("conversation_id", conversationId);
    if (cursor) query = query.lt("created_at", cursor);
    const { data, error } = await query;
    if (error) throw error;
    const rows = (data ?? []) as { id: string; conversation_id: string; sender_id: string; body: string | null; created_at: string }[];
    if (rows.length === 0) break;
    for (const row of rows) {
      scanned++;
      const snippet = snippetOf(row.body === null ? null : decryptText(row.body), needle);
      if (snippet !== null) found.push({ id: row.id, conversation_id: row.conversation_id, sender_id: row.sender_id, created_at: row.created_at, snippet });
      if (found.length >= SEARCH_HITS || scanned >= SEARCH_SCAN_MAX) {
        // 続きは、ここで止めた行より前から
        nextBefore = row.created_at;
        break scan;
      }
    }
    if (rows.length < SEARCH_PAGE) break;
    cursor = rows[rows.length - 1].created_at;
  }

  const convs = await loadSummaries([...new Set(found.map((f) => f.conversation_id))]);
  const convName = new Map(convs.map((c) => [c.id, c.name]));
  const senderIds = [...new Set(found.map((f) => f.sender_id))];
  const names = new Map<string, string>();
  if (senderIds.length) {
    const { data: users, error: usersError } = await sb.from("sc_users").select("id, display_name").in("id", senderIds);
    if (usersError) throw usersError;
    for (const u of (users ?? []) as { id: string; display_name: string }[]) names.set(u.id, u.display_name);
  }
  res.set("Cache-Control", "no-store").json({
    hits: found.map((f) => ({
      id: f.id,
      conversationId: f.conversation_id,
      conversationName: convName.get(f.conversation_id) ?? "（一覧にないチャット）",
      senderName: names.get(f.sender_id) ?? "不明",
      createdAt: f.created_at,
      snippet: f.snippet
    })),
    nextBefore,
    scanned
  });
});

// ---- お知らせ（開発チームから全ユーザーへ）----
const announceSchema = z.object({ body: z.string().trim().min(1).max(1000) });

admin.post("/admin/announcements", requirePerm("news"), async (req, res) => {
  const parsed = announceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "お知らせの本文を入力してください（1000文字まで）。" });
    return;
  }
  const { data, error } = await sb.from("sc_users").select("id").eq("is_bot", false).neq("id", TEAM_ID);
  if (error) throw error;
  const ids = (data ?? []).map((row: { id: string }) => row.id);
  if (!ids.length) {
    res.status(400).json({ error: "送る相手がいません。" });
    return;
  }
  // 人数が多いと時間がかかるので、送信は裏で続ける
  sendAnnouncement(ids, parsed.data.body).catch((err) => console.error("お知らせの送信に失敗しました", err));
  res.json({ ok: true, queued: ids.length });
});

// ---- チャット閲覧（フルアクセス必須。送信や編集はできない）----
const CONV_COLUMNS = "id, is_group, title, is_open, last_message_at, last_preview";
type ConvRow = {
  id: string;
  is_group: boolean;
  title: string | null;
  is_open: boolean;
  last_message_at: string;
  last_preview: string | null;
};

async function loadSummaries(ids: string[]) {
  if (!ids.length) return [];
  const { data: convs, error } = await sb
    .from("sc_conversations")
    .select(CONV_COLUMNS)
    .in("id", ids)
    .order("last_message_at", { ascending: false });
  if (error) throw error;
  return summarize((convs ?? []) as ConvRow[]);
}

async function summarize(rows: ConvRow[]) {
  if (!rows.length) return [];
  const { data, error } = await sb
    .from("sc_members")
    .select("conversation_id, role, sc_users(id, username, display_name)")
    .in("conversation_id", rows.map((r) => r.id));
  if (error) throw error;
  const byConv = new Map<string, { id: string; username: string; displayName: string; role: string }[]>();
  for (const row of (data ?? []) as any[]) {
    // 退会などで相手のユーザーが無いときは、その人を一覧から外す（落ちないように）
    if (!row.sc_users) continue;
    const list = byConv.get(row.conversation_id) ?? [];
    list.push({ id: row.sc_users.id, username: row.sc_users.username, displayName: row.sc_users.display_name, role: row.role });
    byConv.set(row.conversation_id, list);
  }
  return rows.map((r) => {
    const members = byConv.get(r.id) ?? [];
    return {
      id: r.id,
      isGroup: r.is_group,
      isOpen: r.is_open,
      name: r.is_group ? r.title ?? "グループ" : members.map((m) => m.displayName).join(" と ") || "トーク",
      memberCount: members.length,
      lastMessageAt: r.last_message_at,
      lastPreview: decryptText(r.last_preview),
      members
    };
  });
}

// 管理画面に出す表示。文章・システム文は本文、投票は質問文、それ以外（画像・スタンプ・通話など）は種類名だけ
// （画像のパスや通話・スタンプの ID はそのまま出さない）
const KIND_LABEL: Record<string, string> = { image: "画像", stamp: "スタンプ", call: "通話", game: "ミニゲーム", contact: "連絡先", poll: "投票" };
function displayOf(kind: string, rawBody: string | null): { body: string | null; label: string | null } {
  if (kind === "text" || kind === "system") return { body: rawBody === null ? null : decryptText(rawBody), label: null };
  if (kind === "poll") {
    let question: string | null = null;
    try {
      const data = JSON.parse(rawBody === null ? "null" : decryptText(rawBody)) as { question?: unknown } | null;
      if (data && typeof data.question === "string") question = data.question;
    } catch {
      question = null;
    }
    return { body: question, label: KIND_LABEL.poll };
  }
  return { body: null, label: KIND_LABEL[kind] ?? kind };
}

// チャット一覧は新しい順に100件ずつ。続きは before（最後の時刻）で取る
admin.get("/admin/conversations", requireFullAccess, async (req, res) => {
  const beforeRaw = typeof req.query.before === "string" ? req.query.before : null;
  let query = sb.from("sc_conversations").select(CONV_COLUMNS).order("last_message_at", { ascending: false }).limit(100);
  if (beforeRaw) {
    const before = new Date(beforeRaw);
    if (Number.isNaN(before.getTime())) {
      res.status(400).json({ error: "日時の指定が正しくありません。" });
      return;
    }
    query = query.lt("last_message_at", before.toISOString());
  }
  const { data, error } = await query;
  if (error) throw error;
  res.json(await summarize((data ?? []) as ConvRow[]));
});

admin.get("/admin/conversations/:id", requireFullAccess, async (req, res) => {
  const id = idParam(req, res);
  if (!id) return;
  const { data, error } = await sb.from("sc_conversations").select(CONV_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) {
    res.status(404).json({ error: "チャットが見つかりません。" });
    return;
  }
  const [summary] = await summarize([data as ConvRow]);
  res.json(summary);
});

admin.get("/admin/conversations/:id/messages", requireFullAccess, async (req, res) => {
  const id = idParam(req, res);
  if (!id) return;
  const beforeRaw = typeof req.query.before === "string" ? req.query.before : null;
  const before = beforeRaw ? new Date(beforeRaw) : null;
  if (before && Number.isNaN(before.getTime())) {
    res.status(400).json({ error: "日時の指定が正しくありません。" });
    return;
  }
  let query = sb
    .from("sc_messages")
    .select("id, sender_id, kind, body, created_at, edited_at, deleted_at, forwarded, reply_to_id")
    .eq("conversation_id", id);
  if (before) query = query.lt("created_at", before.toISOString());
  const { data, error } = await query.order("created_at", { ascending: false }).limit(50);
  if (error) throw error;
  const rows = ((data ?? []) as any[]).reverse();
  const senderIds = [...new Set(rows.map((r) => r.sender_id as string))];
  const names = new Map<string, string>();
  if (senderIds.length) {
    const { data: users, error: usersError } = await sb.from("sc_users").select("id, display_name").in("id", senderIds);
    if (usersError) throw usersError;
    for (const u of (users ?? []) as { id: string; display_name: string }[]) names.set(u.id, u.display_name);
  }
  res.json(
    rows.map((r) => {
      const deleted = r.deleted_at !== null;
      const shown = deleted ? { body: null, label: null } : displayOf(r.kind, r.body);
      return {
        id: r.id,
        senderId: r.sender_id,
        senderName: names.get(r.sender_id) ?? "不明",
        kind: r.kind,
        body: shown.body,
        label: shown.label,
        deleted,
        edited: r.edited_at !== null,
        forwarded: r.forwarded,
        replyToId: r.reply_to_id,
        createdAt: r.created_at
      };
    })
  );
});


// ---- アンケート（管理者パネルから作成・配信・集計）----
admin.get("/admin/surveys", requirePerm("survey"), async (_req, res) => {
  const { data, error } = await sb
    .from("sc_surveys")
    .select("id, title, description, questions, active, published_at, created_at")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  const rows = (data ?? []) as SurveyRow[];
  const counts = await Promise.all(
    rows.map(async (s) => {
      const { count } = await sb.from("sc_survey_answers").select("user_id", { count: "exact", head: true }).eq("survey_id", s.id);
      return count ?? 0;
    })
  );
  res.json(
    rows.map((s, i) => ({
      id: s.id,
      title: s.title,
      active: Boolean(s.active),
      publishedAt: s.published_at ?? null,
      createdAt: s.created_at ?? null,
      questionCount: s.questions.length,
      answerCount: counts[i]
    }))
  );
});

admin.post("/admin/surveys", requirePerm("survey"), async (req, res) => {
  const parsed = surveyInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "アンケートの内容を確かめてください。" });
    return;
  }
  const now = new Date().toISOString();
  const { data, error } = await sb
    .from("sc_surveys")
    .insert({
      title: parsed.data.title,
      description: parsed.data.description,
      questions: normalizeQuestions(parsed.data.questions),
      active: parsed.data.publish,
      published_at: parsed.data.publish ? now : null
    })
    .select("id")
    .single();
  if (error) throw error;
  res.status(201).json({ id: (data as { id: string }).id });
});

admin.get("/admin/surveys/:id", requirePerm("survey"), async (req, res) => {
  const id = String(req.params.id);
  if (!UUID.test(id)) {
    res.status(404).json({ error: "アンケートが見つかりません。" });
    return;
  }
  const { data: survey, error } = await sb.from("sc_surveys").select("id, title, description, questions, active, published_at, created_at").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!survey) {
    res.status(404).json({ error: "アンケートが見つかりません。" });
    return;
  }
  const { data: rows, error: answerError } = await sb.from("sc_survey_answers").select("answers").eq("survey_id", id).limit(5000);
  if (answerError) throw answerError;
  const answers = (rows ?? []).map((r: { answers: Record<string, unknown> }) => r.answers);
  const s = survey as SurveyRow;
  // 選択式は選択肢ごとの人数、自由記述は回答の文章だけ（誰が書いたかは出さない）
  const results = (s.questions as SurveyQuestion[]).map((q) => {
    if (q.type === "text") {
      const texts = answers.map((a) => a[q.id]).filter((v): v is string => typeof v === "string");
      return { id: q.id, text: q.text, type: q.type, required: q.required, texts: texts.slice(0, 200), options: [], counts: [] as number[] };
    }
    const counts = q.options.map(() => 0);
    for (const a of answers) {
      const v = a[q.id];
      const picks: unknown[] = typeof v === "number" ? [v] : Array.isArray(v) ? v : [];
      for (const p of picks) if (typeof p === "number" && counts[p] !== undefined) counts[p]++;
    }
    return { id: q.id, text: q.text, type: q.type, required: q.required, texts: [] as string[], options: q.options, counts };
  });
  res.json({
    id: s.id,
    title: s.title,
    description: s.description,
    active: Boolean(s.active),
    publishedAt: s.published_at ?? null,
    createdAt: s.created_at ?? null,
    respondents: answers.length,
    questions: results
  });
});

// 配信を始める・止める（始めた日時は最初の1回だけ記録する）
admin.patch("/admin/surveys/:id", requirePerm("survey"), async (req, res) => {
  const id = String(req.params.id);
  const active = typeof req.body?.active === "boolean" ? req.body.active : null;
  if (!UUID.test(id) || active === null) {
    res.status(400).json({ error: "配信の指定が正しくありません。" });
    return;
  }
  const { data: current, error: readError } = await sb.from("sc_surveys").select("published_at").eq("id", id).maybeSingle();
  if (readError) throw readError;
  if (!current) {
    res.status(404).json({ error: "アンケートが見つかりません。" });
    return;
  }
  const publishedAt = active && !(current as { published_at: string | null }).published_at ? new Date().toISOString() : undefined;
  const { error } = await sb.from("sc_surveys").update({ active, ...(publishedAt ? { published_at: publishedAt } : {}) }).eq("id", id);
  if (error) throw error;
  res.json({ ok: true, active });
});

admin.delete("/admin/surveys/:id", requirePerm("survey"), async (req, res) => {
  const id = String(req.params.id);
  if (!UUID.test(id)) {
    res.status(404).json({ error: "アンケートが見つかりません。" });
    return;
  }
  const { error } = await sb.from("sc_surveys").delete().eq("id", id);
  if (error) throw error;
  res.json({ ok: true });
});

// お問い合わせ・欲しい機能の一覧（/fordev から届いたもの）
const FEEDBACK_STATUSES = ["new", "reviewing", "done"] as const;

admin.get("/admin/feedback", requirePerm("feedback"), async (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : "";
  let query = sb
    .from("sc_feedback")
    .select("id, user_id, kind, title, body, contact, status, created_at")
    .order("created_at", { ascending: false })
    .limit(300);
  if ((FEEDBACK_STATUSES as readonly string[]).includes(status)) query = query.eq("status", status);
  const { data, error } = await query;
  if (error) throw error;
  const rows = (data ?? []) as { user_id: string }[];
  const ids = [...new Set(rows.map((r) => r.user_id))];
  const { data: users, error: userError } = ids.length
    ? await sb.from("sc_users").select("id, username, display_name").in("id", ids)
    : { data: [], error: null };
  if (userError) throw userError;
  const byId = new Map(((users ?? []) as { id: string; username: string; display_name: string }[]).map((u) => [u.id, u]));
  res.json(
    rows.map((r) => {
      const u = byId.get(r.user_id);
      return { ...r, user: u ? { username: u.username, displayName: u.display_name } : null };
    })
  );
});

admin.patch("/admin/feedback/:id", requirePerm("feedback"), async (req, res) => {
  const id = String(req.params.id);
  const status = req.body?.status;
  if (!UUID.test(id) || !(FEEDBACK_STATUSES as readonly unknown[]).includes(status)) {
    res.status(400).json({ error: "状態を確かめてください。" });
    return;
  }
  const { error } = await sb.from("sc_feedback").update({ status }).eq("id", id);
  if (error) throw error;
  res.json({ ok: true });
});

// ---- アカウントの完全削除（フルアクセス必須・元に戻せません）----
// 送ったメッセージ・画像（Turso の実体も）・友だち・投票・ノート・掲示板などを消す。
// 画像の実体を消せなかったときは、ユーザーを消さずに止める（やり直せるように）。
const purgeSchema = z.object({ confirm: z.string().trim().max(40) });

admin.delete("/admin/users/:id/purge", requireFullAccess, async (req, res) => {
  const id = idParam(req, res);
  if (!id) return;
  const { data: user, error: userError } = await sb
    .from("sc_users")
    .select("id, username, display_name, avatar_path")
    .eq("id", id)
    .maybeSingle();
  if (userError) throw userError;
  if (!user) {
    res.status(404).json({ error: "ユーザーが見つかりません。" });
    return;
  }
  // 誤操作を防ぐため、ユーザー名の入力を求める
  const parsed = purgeSchema.safeParse(req.body);
  if (!parsed.success || parsed.data.confirm !== user.username) {
    res.status(400).json({ error: "確認のため、ユーザー名を正しく入力してください。" });
    return;
  }
  // 管理人に任命されている人は、先に管理人から外してもらう
  const { data: manager, error: managerError } = await sb.from("sc_admin_managers").select("user_id").eq("user_id", id).maybeSingle();
  if (managerError) throw managerError;
  if (manager) {
    res.status(400).json({ error: "管理人に任命されている人は、先に管理人から外してから削除してください。" });
    return;
  }

  // 送った画像メッセージの ID を集める（CDN のキャッシュを消すため）
  async function imageMessageIds(userId: string): Promise<string[]> {
    const ids: string[] = [];
    const { data, error } = await sb.from("sc_messages").select("id").eq("sender_id", userId).eq("kind", "image");
    if (error) throw error;
    for (const row of (data ?? []) as { id: string }[]) ids.push(row.id);
    return ids;
  }

  // 1. 送った画像の実体（Turso）を消す。1つでも失敗したら、ユーザーの行は残したまま止める
  let removedImages = 0;
  try {
    let after: string | null = null;
    for (;;) {
      let query = sb.from("sc_messages").select("id, body").eq("sender_id", id).eq("kind", "image").order("id", { ascending: true }).limit(100);
      if (after) query = query.gt("id", after);
      const { data, error } = await query;
      if (error) throw error;
      const rows = (data ?? []) as { id: string; body: string | null }[];
      if (!rows.length) break;
      for (const row of rows) {
        const path = decryptText(row.body);
        if (path) {
          await deleteBlobOrThrow(path);
          removedImages++;
        }
      }
      after = rows[rows.length - 1].id;
    }
    // アイコン画像
    await removeImage(user.avatar_path ?? null);
  } catch (error) {
    console.error("アカウント削除: 画像の実体を消せませんでした", error);
    res.status(500).json({ error: "画像を消せなかったため、削除を中止しました。少し待ってからもう一度試してください。" });
    return;
  }

  // CDN（Cloudflare）に残っている画像も消す（送った画像・アイコン）
  const imageIds = await imageMessageIds(id);
  await purgeCdnPaths([
    ...imageIds.flatMap((messageId) => messageImagePaths(messageId)),
    ...(user.avatar_path ? [`/api/users/${id}/avatar?v=${avatarVersionOf(user.avatar_path)}`] : [])
  ]);

  // 2. このユーザーが最後に送ったトークは、一覧の文を残っているメッセージに直す（消えた人の文が残らないように）
  const { data: touched, error: touchedError } = await sb.from("sc_conversations").select("id").eq("last_sender_id", id);
  if (touchedError) throw touchedError;

  // 3. ユーザーの行を消す。関連する行（セッション・メッセージ・友だち・メンバー等）は外部キーの「cascade」で一緒に消える
  const { error: deleteError } = await sb.from("sc_users").delete().eq("id", id);
  if (deleteError) throw deleteError;

  for (const conversation of touched ?? []) {
    const { data: latest, error: latestError } = await sb
      .from("sc_messages")
      .select("kind, body, sender_id, created_at")
      .eq("conversation_id", conversation.id)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latestError) {
      console.error("アカウント削除: 一覧の文を直せませんでした", latestError);
      continue;
    }
    if (!latest) {
      await sb.from("sc_conversations").update({ last_sender_id: null, last_preview: null }).eq("id", conversation.id);
      continue;
    }
    const text = latest.kind === "text" || latest.kind === "system" ? decryptText(latest.body) ?? "" : PREVIEW_LABEL[latest.kind] ?? "";
    await sb
      .from("sc_conversations")
      .update({ last_message_at: latest.created_at, last_sender_id: latest.sender_id, last_preview: encryptText(text.slice(0, 80)) })
      .eq("id", conversation.id);
  }

  // 4. メモリ上に残っている情報（BAN・ログイン・アイコン・接続）も消す
  forgetBan(id);
  forgetSessionsOf(id);
  forgetAvatarPath(`user:${id}`);
  disconnectUser(id);

  console.warn(`[admin] アカウントを完全削除しました: ${user.username} (${id})`);
  res.json({ ok: true, username: user.username, removedImages });
});
