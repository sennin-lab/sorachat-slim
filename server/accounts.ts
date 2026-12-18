import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { config, missingSenninSettings } from "./config.js";
import { cookieBase, currentUserId, banOfUser, endSession, randomToken, requireAuth, sessionUserId, SESSION_COOKIE, signRealtimeToken, startSession } from "./auth.js";
import { cachedAvatarPath, forgetAvatarPath, isAllowedImage, readImage, rememberAvatarPath, removeImage, saveImage, upload } from "./media.js";
import { friendIdsOf, friendshipOf } from "./friends.js";
import { avatarVersionOf } from "./avatarVersion.js";
import { disableAi, enableAi } from "./senninai.js";
import { sb } from "./supabase.js";
import { saveSenninPointsGrant } from "./senninPoints.js";
import { befriendTeam } from "./team.js";
import { requestIp, manualIp, isIpBanned } from "./ipBans.js";

export const accounts = Router();

// 仙人アカウントのログインの失敗（画面に出すメッセージ）
class SenninError extends Error {}

const hits = new Map<string, { count: number; reset: number }>();
const authLimit = (req: Request, res: Response, next: NextFunction) => {
  const key = req.ip ?? "unknown";
  const now = Date.now();
  const entry = hits.get(key);
  if (!entry || entry.reset < now) {
    hits.set(key, { count: 1, reset: now + 60_000 });
    next();
    return;
  }
  entry.count += 1;
  if (entry.count > 20) {
    res.status(429).json({ error: "試行回数が多すぎます。少し待ってから再度お試しください。" });
    return;
  }
  next();
};

const UUID = /^[0-9a-f-]{36}$/i;
const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_]{3,20}$/, "ユーザー名は英小文字・数字・_ の3〜20文字で入力してください。");
const passwordSchema = z
  .string()
  .min(8, "パスワードは8文字以上にしてください。")
  .max(72, "パスワードは72文字以内にしてください。");
const nameSchema = z.string().trim().min(1, "表示名を入力してください。").max(40, "表示名は40文字以内にしてください。");

const registerSchema = z.object({
  username: usernameSchema,
  password: passwordSchema,
  displayName: nameSchema,
  // IP が取得できなかったときだけ、利用者が手入力する IP
  manualIp: z.string().max(64).optional()
});
const loginSchema = z.object({
  username: z.string().trim().toLowerCase().min(1).max(20),
  password: z.string().min(1).max(72)
});

export const COVER_THEMES = ["green", "sky", "sunset", "lavender", "sand", "graphite"] as const;

const updateMeSchema = z.object({
  displayName: nameSchema.optional(),
  username: usernameSchema.optional(),
  bio: z.string().max(200).optional(),
  contact: z.string().max(120).optional(),
  profileUrl: z.string().max(200).refine((value) => !value || /^https?:\/\//i.test(value), "URLはhttps:// または http:// から入力してください。").optional(),
  notifyDm: z.boolean().optional(),
  notifyPreview: z.boolean().optional(),
  coverTheme: z.enum(COVER_THEMES).optional(),
  aiEnabled: z.boolean().optional(),
  // 仙人アカウントの連携の確認を、今後表示しない（「今後表示しない」を押したとき）
  senninLinkPromptHidden: z.boolean().optional()
});

async function loadMe(userId: string) {
  // ログインに必要な列だけで読む（ここが失敗するとログインできなくなるため、新しい列は含めない）
  const { data, error } = await sb
    .from("sc_users")
    .select("id, username, display_name, bio, contact, profile_url, avatar_path, notify_dm, sennin_id, cover_theme, ai_enabled")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  // 通知の本文の設定は、ログインに必要な列とは別に読む（この列がなくてもログインできるように）
  const { data: pref } = await sb.from("sc_users").select("notify_preview").eq("id", userId).maybeSingle();
  // 連携の確認を今後出さない設定も、ログインに必要な列とは別に読む（この列がなくてもログインできるように）
  const { data: linkPref, error: linkPrefError } = await sb
    .from("sc_users")
    .select("sennin_link_prompt_hidden")
    .eq("id", userId)
    .maybeSingle();
  return {
    id: data.id as string,
    username: data.username as string,
    displayName: data.display_name as string,
    bio: data.bio as string,
    contact: (data.contact ?? "") as string,
    profileUrl: (data.profile_url ?? "") as string,
    hasAvatar: Boolean(data.avatar_path),
    avatarVersion: avatarVersionOf(data.avatar_path as string | null),
    notifyDm: data.notify_dm as boolean,
    notifyPreview: Boolean((pref as { notify_preview?: boolean } | null)?.notify_preview),
    sennin: Boolean(data.sennin_id),
    senninLinkPromptHidden: linkPrefError ? false : Boolean((linkPref as { sennin_link_prompt_hidden?: boolean } | null)?.sennin_link_prompt_hidden),
    coverTheme: (data.cover_theme ?? "green") as string,
    aiEnabled: Boolean(data.ai_enabled)
  };
}

// ユーザーを作る（IP を記録する）。ユーザー名が使われていれば 23505 のエラーを投げる
async function createUser(username: string, password: string, displayName: string, ip: string): Promise<string> {
  const { data, error } = await sb.rpc("sc_register", {
    p_username: username,
    p_password: password,
    p_name: displayName
  });
  if (error) throw error;
  const userId = data as string;
  const { error: ipError } = await sb.from("sc_users").update({ signup_ip: ip, last_ip: ip }).eq("id", userId);
  if (ipError) console.error("[register] 登録時の IP を保存できませんでした:", ipError);
  return userId;
}

accounts.post("/auth/register", authLimit, async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  // IP の確認：取得できないときは、利用者に IP を手入力してもらう（画面にモーダルを出す）
  const ip = requestIp(req) ?? manualIp(parsed.data.manualIp);
  if (!ip) {
    res.status(428).json({ code: "ip_required", error: "IPアドレスを取得できませんでした。IPアドレスを入力してください。" });
    return;
  }
  if (isIpBanned(ip)) {
    res.status(403).json({ error: "このネットワークからは利用できません。" });
    return;
  }
  const { username, password, displayName } = parsed.data;
  let userId: string;
  try {
    userId = await createUser(username, password, displayName, ip);
  } catch (error) {
    if ((error as { code?: string })?.code === "23505") {
      res.status(409).json({ error: "そのユーザー名は使われています。" });
      return;
    }
    throw error;
  }
  // 新しい人には、開発チームを友だちに追加しておく（お知らせを受け取れるように）
  await befriendTeam(userId).catch((error) => console.error("開発チームの友だち追加に失敗しました", error));
  await startSession(res, userId);
  res.json({ ok: true });
});

accounts.post("/auth/login", authLimit, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "ユーザー名とパスワードを入力してください。" });
    return;
  }
  const { data, error } = await sb.rpc("sc_check_password", {
    p_username: parsed.data.username,
    p_password: parsed.data.password
  });
  if (error) throw error;
  if (!data) {
    res.status(401).json({ error: "ユーザー名かパスワードが違います。" });
    return;
  }
  // 利用停止中でもログインは通す。アプリ側で利用停止の画面（期限つき）を出す
  const loginIp = requestIp(req);
  if (loginIp) {
    const { error: ipError } = await sb.from("sc_users").update({ last_ip: loginIp }).eq("id", data as string);
    if (ipError) console.error("[login] 最後の IP を保存できませんでした:", ipError);
  }
  await startSession(res, data as string);
  res.json({ ok: true });
});

// 仙人アカウントの認可画面へ送る（ログインと連携で共通）。
// linkUserId を渡すと「連携」になる。そのときは、連携を始めた人の ID を Cookie に入れて、戻ったとき同じ人か確かめる
function startSenninAuth(res: Response, linkUserId?: string): string {
  const { clientId, authorizationUrl, redirectUri, loginScope } = config.sennin;
  const state = randomToken(24);
  const verifier = randomToken(48);
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const mode = linkUserId ? `link.${linkUserId}` : "login";
  res.cookie("sc_oauth", `${state}.${verifier}.${mode}`, { ...cookieBase, maxAge: 10 * 60 * 1000 });
  const url = new URL(authorizationUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("scope", loginScope);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

accounts.get("/auth/sennin/login", (_req, res) => {
  const { clientId, authorizationUrl } = config.sennin;
  if (!clientId || !authorizationUrl) {
    console.error(`[sennin] 仙人アカウントの設定が足りません: ${missingSenninSettings().join("、")}`);
    res.redirect(`${config.appOrigin}/?auth_error=${encodeURIComponent("仙人アカウントは現在利用できません。")}`);
    return;
  }
  res.redirect(startSenninAuth(res));
});

// 今ログインしているソラチャットのアカウントに、仙人アカウントを連携する。
// 押した人がログイン中であることが条件。結果はアプリに戻って、画面の上に知らせる
accounts.get("/auth/sennin/link", async (req, res) => {
  const back = (query: string) => res.redirect(`${config.appOrigin}/?${query}`);
  const { clientId, authorizationUrl } = config.sennin;
  if (!clientId || !authorizationUrl) {
    console.error(`[sennin] 仙人アカウントの設定が足りません: ${missingSenninSettings().join("、")}`);
    back(`sennin_link=error&msg=${encodeURIComponent("仙人アカウントは現在利用できません。")}`);
    return;
  }
  const userId = await sessionUserId(req.cookies?.[SESSION_COOKIE]);
  if (!userId) {
    back(`auth_error=${encodeURIComponent("連携するには、先にソラチャットにログインしてください。")}`);
    return;
  }
  if (await banOfUser(userId)) {
    back(`sennin_link=error&msg=${encodeURIComponent("利用停止中は、仙人アカウントを連携できません。")}`);
    return;
  }
  const { data, error } = await sb.from("sc_users").select("sennin_id").eq("id", userId).maybeSingle();
  if (error) throw error;
  if (data?.sennin_id) {
    back(`sennin_link=ok&msg=${encodeURIComponent("すでに仙人アカウントと連携されています。")}`);
    return;
  }
  res.redirect(startSenninAuth(res, userId));
});

export async function fetchSenninProfile(accessToken: string) {
  const headers = { authorization: `Bearer ${accessToken}`, accept: "application/json" };
  const fetchJson = (url: string) =>
    fetch(url, { headers }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const pick = (payload: any) => payload?.user ?? payload?.data ?? payload;
  let data = pick(await fetchJson(config.sennin.userinfoUrl));
  if (!data?.id && !data?.sub) data = pick(await fetchJson(config.sennin.meUrl));
  const id = data?.id ?? data?.sub ?? data?.user_id;
  if (!id) throw new Error("仙人アカウントの情報を取得できませんでした。");
  return {
    id: String(id),
    name: String(data.name ?? data.display_name ?? data.username ?? "仙人ユーザー").slice(0, 40)
  };
}

// ログイン中のアカウントに仙人アカウントを連携する。結果の文言を返す（使われていれば SenninError）
async function linkSenninAccount(userId: string, senninId: string): Promise<string> {
  const mine = await sb.from("sc_users").select("sennin_id").eq("id", userId).maybeSingle();
  if (mine.error) throw mine.error;
  if (mine.data?.sennin_id === senninId) return "すでに仙人アカウントと連携されています。";
  if (mine.data?.sennin_id) throw new SenninError("このアカウントは、すでに別の仙人アカウントと連携されています。");
  const taken = await sb.from("sc_users").select("id").eq("sennin_id", senninId).maybeSingle();
  if (taken.error) throw taken.error;
  if (taken.data) throw new SenninError("この仙人アカウントは、すでに別のソラチャットアカウントと連携されています。");
  const { error } = await sb.from("sc_users").update({ sennin_id: senninId }).eq("id", userId).is("sennin_id", null);
  if (error) {
    // 同時に別の人が連携した場合は、unique 制約で止まる
    if (error.code === "23505") throw new SenninError("この仙人アカウントは、すでに別のソラチャットアカウントと連携されています。");
    throw error;
  }
  return "仙人アカウントを連携しました。";
}

async function upsertSenninUser(senninId: string, name: string) {
  const found = await sb.from("sc_users").select("id").eq("sennin_id", senninId).maybeSingle();
  if (found.error) throw found.error;
  if (found.data) return found.data.id as string;
  const inserted = await sb
    .from("sc_users")
    .insert({ username: `sn_${crypto.randomBytes(6).toString("hex")}`, display_name: name, sennin_id: senninId })
    .select("id")
    .single();
  if (inserted.error) throw inserted.error;
  return inserted.data.id as string;
}

// 仙人アカウントを連携する（ストア用）。ログイン中の人が押すと、仙人アカウントの許可画面へ進む
// ログイン画面に出す方法（仙人アカウントは設定があるときだけ）
accounts.get("/auth/options", (_req, res) => {
  const { clientId, authorizationUrl, tokenUrl, redirectUri } = config.sennin;
  res.set("Cache-Control", "no-store");
  res.json({ sennin: Boolean(clientId && authorizationUrl && tokenUrl && redirectUri) });
});

// トークン交換の失敗理由を、利用者（と開発者）が直せる言葉にする
function senninTokenHint(code: string): string {
  switch (code) {
    case "invalid_grant":
      return "認可コードが期限切れ・使用済み、またはredirect_uriが一致しません";
    case "invalid_client":
      return "クライアントIDまたはシークレットが違います";
    case "unauthorized_client":
      return "このクライアントはこの操作を許可されていません";
    case "invalid_request":
      return "リクエストの内容が不正です（PKCEなど）";
    case "temporarily_unavailable":
      return "仙人アカウント側が混み合っています。少し待ってください";
    default:
      return code;
  }
}

// 認可コードをトークンに交換する（ログインと連携で共通）
async function exchangeSenninCode(code: string, verifier: string) {
  const headers: Record<string, string> = {
    "content-type": "application/x-www-form-urlencoded",
    accept: "application/json"
  };
  if (config.sennin.clientSecret) {
    headers.authorization = `Basic ${Buffer.from(`${config.sennin.clientId}:${config.sennin.clientSecret}`).toString("base64")}`;
  }
  const tokenResponse = await fetch(config.sennin.tokenUrl, {
    method: "POST",
    headers,
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: config.sennin.redirectUri,
      client_id: config.sennin.clientId,
      code_verifier: verifier
    })
  });
  const tokenData: any = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok || typeof tokenData.access_token !== "string") {
    // 失敗の理由を、サーバーのログと画面の両方に出す（シークレットやコードは出さない）
    const code = typeof tokenData.error === "string" ? tokenData.error : `HTTP ${tokenResponse.status}`;
    const description = typeof tokenData.error_description === "string" ? tokenData.error_description : "";
    console.error(`[sennin] トークン交換に失敗しました: status=${tokenResponse.status} error=${code} ${description}`);
    throw new SenninError(`トークンを取得できませんでした（${senninTokenHint(code)}）。`);
  }
  return tokenData as { access_token: string; refresh_token?: unknown };
}

accounts.get("/auth/sennin/callback", async (req, res) => {
  // Cookie の形式: <state>.<verifier>.login または <state>.<verifier>.link.<連携する人のID>
  const parts = String(req.cookies?.sc_oauth ?? "").split(".");
  const [state, verifier] = parts;
  const linkUserId = parts[2] === "link" ? (parts[3] ?? "") : "";
  // ポイント連携（points.<ユーザーID>）：ポイントを使う許可をもらい、更新トークンを暗号化して保存する
  const pointsUserId = parts[2] === "points" ? (parts[3] ?? "") : "";
  // 連携のときは、結果をアプリの上に出す（ログイン画面のエラーにはしない）
  const fail = (message: string) => {
    res.clearCookie("sc_oauth", cookieBase);
    const query = pointsUserId
      ? `sennin_points=error&msg=${encodeURIComponent(message)}`
      : linkUserId
        ? `sennin_link=error&msg=${encodeURIComponent(message)}`
        : `auth_error=${encodeURIComponent(message)}`;
    res.redirect(`${config.appOrigin}/?${query}`);
  };
  if (typeof req.query.error === "string") {
    fail("仙人アカウントでの認証がキャンセルされました。");
    return;
  }
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const returned = typeof req.query.state === "string" ? req.query.state : "";
  if (!code || !state || !verifier || state !== returned) {
    fail("認証情報を確認できませんでした。もう一度お試しください。");
    return;
  }
  try {
    const tokenData = await exchangeSenninCode(code, verifier);
    if (pointsUserId) {
      const current = await sessionUserId(req.cookies?.[SESSION_COOKIE]);
      if (current !== pointsUserId) {
        throw new SenninError("ログインしているアカウントが変わったため、連携できませんでした。もう一度お試しください。");
      }
      if (typeof tokenData.refresh_token !== "string") {
        throw new SenninError("ポイントの連携に必要な情報を受け取れませんでした。");
      }
      await saveSenninPointsGrant(pointsUserId, tokenData.refresh_token);
      res.clearCookie("sc_oauth", cookieBase);
      res.redirect(`${config.appOrigin}/?sennin_points=ok&msg=${encodeURIComponent("ポイントを使えるように連携しました。")}`);
      return;
    }
    const profile = await fetchSenninProfile(tokenData.access_token);
    if (linkUserId) {
      // 連携を始めた人と、いまログインしている人が同じかを確かめる（別の人の画面で連携されないように）
      const current = await sessionUserId(req.cookies?.[SESSION_COOKIE]);
      if (current !== linkUserId) {
        throw new SenninError("ログインしているアカウントが変わったため、連携できませんでした。もう一度お試しください。");
      }
      const message = await linkSenninAccount(linkUserId, profile.id);
      res.clearCookie("sc_oauth", cookieBase);
      res.redirect(`${config.appOrigin}/?sennin_link=ok&msg=${encodeURIComponent(message)}`);
      return;
    }
    const userId = await upsertSenninUser(profile.id, profile.name);
    await befriendTeam(userId).catch((error) => console.error("開発チームの友だち追加に失敗しました", error));
    res.clearCookie("sc_oauth", cookieBase);
    await startSession(res, userId);
    res.redirect(`${config.appOrigin}/`);
  } catch (error) {
    if (error instanceof SenninError) {
      fail(error.message.slice(0, 180));
      return;
    }
    fail(error instanceof Error ? error.message.slice(0, 180) : "仙人アカウントへの接続に失敗しました。");
  }
});

accounts.post("/auth/logout", async (req, res) => {
  // 利用停止中はログアウトさせない（利用停止の画面から抜けられないように）
  const userId = await sessionUserId(req.cookies?.[SESSION_COOKIE]);
  const ban = userId ? await banOfUser(userId) : null;
  if (ban) {
    res.status(403).json({ error: "利用停止中はログアウトできません。", ban });
    return;
  }
  await endSession(req.cookies?.[SESSION_COOKIE]);
  res.clearCookie(SESSION_COOKIE, cookieBase);
  res.json({ ok: true });
});

accounts.get("/me", requireAuth, async (_req, res) => {
  const me = await loadMe(currentUserId(res));
  if (!me) {
    res.status(401).json({ error: "ログインしてください。" });
    return;
  }
  res.json(me);
});

accounts.post("/me", requireAuth, async (req, res) => {
  const parsed = updateMeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  const body = parsed.data;
  const update: Record<string, unknown> = {};
  if (body.displayName !== undefined) update.display_name = body.displayName;
  if (body.username !== undefined) update.username = body.username;
  if (body.bio !== undefined) update.bio = body.bio;
  if (body.contact !== undefined) update.contact = body.contact;
  if (body.profileUrl !== undefined) update.profile_url = body.profileUrl;
  if (body.notifyDm !== undefined) update.notify_dm = body.notifyDm;
  if (body.notifyPreview !== undefined) update.notify_preview = body.notifyPreview;
  if (body.coverTheme !== undefined) update.cover_theme = body.coverTheme;
  if (body.aiEnabled !== undefined) update.ai_enabled = body.aiEnabled;
  if (body.senninLinkPromptHidden !== undefined) update.sennin_link_prompt_hidden = body.senninLinkPromptHidden;
  const userId = currentUserId(res);
  const { error } = await sb.from("sc_users").update(update).eq("id", userId);
  if (error) {
    if (error.code === "23505") {
      res.status(409).json({ error: "そのユーザー名は使われています。" });
      return;
    }
    throw error;
  }
  // AI機能をオンにしたら、senninaiとのトークを用意する（一覧に出すため）
  if (body.aiEnabled === true) await enableAi(userId);
  if (body.aiEnabled === false) await disableAi(userId);
  res.json(await loadMe(userId));
});

accounts.post("/me/avatar", requireAuth, upload.single("file"), async (req, res) => {
  if (!isAllowedImage(req.file)) {
    res.status(415).json({ error: "JPEG・PNG・WebP・GIF の画像を選んでください。" });
    return;
  }
  const userId = currentUserId(res);
  // プロフィール画像は、ほかの画像と同じく Turso（sc_blobs）に保存する
  const path = await saveImage(req.file!, `avatars/${userId}`);
  const { data } = await sb.from("sc_users").select("avatar_path").eq("id", userId).maybeSingle();
  const { error } = await sb.from("sc_users").update({ avatar_path: path }).eq("id", userId);
  if (error) {
    // DB の更新に失敗したら、いま保存した画像は使われないので消しておく
    await removeImage(path);
    throw error;
  }
  forgetAvatarPath(`user:${userId}`);
  await removeImage(data?.avatar_path ?? null);
  res.json(await loadMe(userId));
});

accounts.get("/users/suggest", requireAuth, async (req, res) => {
  const q = String(req.query.q ?? "").trim().toLowerCase();
  if (!/^[a-z0-9_]{1,20}$/.test(q)) {
    res.json([]);
    return;
  }
  const { data, error } = await sb
    .from("sc_users")
    .select("id, username, display_name, avatar_path")
    .ilike("username", `${q}%`)
    .neq("id", currentUserId(res))
    .order("username")
    .limit(8);
  if (error) throw error;
  const friendIds = await friendIdsOf(currentUserId(res));
  res.json((data ?? []).map((user) => ({
    id: user.id,
    username: user.username,
    displayName: user.display_name,
    hasAvatar: Boolean(user.avatar_path),
    isFriend: friendIds.has(user.id)
  })));
});

accounts.get("/users/by-username", requireAuth, async (req, res) => {
  const username = String(req.query.username ?? "").trim().toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    res.status(400).json({ error: "ユーザー名の形式が正しくありません。" });
    return;
  }
  const { data, error } = await sb
    .from("sc_users")
    .select("id, username, display_name, avatar_path")
    .eq("username", username)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    res.status(404).json({ error: "そのユーザーは見つかりません。" });
    return;
  }
  // QRで読んだ相手が自分か、すでに友だちかを返す（画面の表示を正しく切り替えるため）
  const me = currentUserId(res);
  const friendIds = await friendIdsOf(me);
  res.json({
    id: data.id,
    username: data.username,
    displayName: data.display_name,
    hasAvatar: Boolean(data.avatar_path),
    isSelf: data.id === me,
    isFriend: friendIds.has(data.id)
  });
});

accounts.get("/users/:id/avatar", requireAuth, async (req, res) => {
  const id = String(req.params.id);
  if (!UUID.test(id)) {
    res.status(404).end();
    return;
  }
  const key = `user:${id}`;
  let avatarPath = cachedAvatarPath(key)?.path;
  if (avatarPath === undefined) {
    const { data, error } = await sb.from("sc_users").select("avatar_path").eq("id", id).maybeSingle();
    if (error) throw error;
    avatarPath = (data?.avatar_path as string | null) ?? null;
    rememberAvatarPath(key, avatarPath);
  }
  if (!avatarPath) {
    res.setHeader("cache-control", "no-store");
    res.status(404).end();
    return;
  }
  // 版（?v=）が今の画像と同じなら、URL が変わらない限りブラウザに保存させる（同じ版はもう取りに来ない）
  const versioned = typeof req.query.v === "string" && req.query.v === avatarVersionOf(avatarPath);
  // 版付きは CDN にも保存できる（公開。最初の取得は認証で確認済み。画像を変えると版が変わり URL も変わる）
  const cacheControl = versioned ? "public, max-age=31536000, immutable" : "private, no-cache";
  const image = await readImage(avatarPath);
  if (!image) {
    res.setHeader("cache-control", "no-store");
    res.status(404).end();
    return;
  }
  res.setHeader("content-type", image.type);
  res.setHeader("cache-control", cacheControl);
  res.send(image.buffer);
});

const noteSchema = z.object({ body: z.string().trim().min(1).max(60) });
const NOTE_MS = 24 * 60 * 60 * 1000;

accounts.get("/me/note", requireAuth, async (_req, res) => {
  const { data, error } = await sb
    .from("sc_notes")
    .select("id, body, expires_at")
    .eq("user_id", currentUserId(res))
    .maybeSingle();
  if (error) throw error;
  const active = data && new Date(data.expires_at).getTime() > Date.now();
  res.json(active ? { id: data.id, body: data.body, expiresAt: data.expires_at } : null);
});

accounts.put("/me/note", requireAuth, async (req, res) => {
  const parsed = noteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "ノートは1〜60文字で入力してください。" });
    return;
  }
  const expiresAt = new Date(Date.now() + NOTE_MS).toISOString();
  const userId = currentUserId(res);
  // ノートは投稿ごとに作り直す（前のノートのいいね・コメントは一緒に消える）
  const { error: deleteError } = await sb.from("sc_notes").delete().eq("user_id", userId);
  if (deleteError) throw deleteError;
  const id = crypto.randomUUID();
  const { error } = await sb.from("sc_notes").insert({ id, user_id: userId, body: parsed.data.body, expires_at: expiresAt });
  if (error) throw error;
  res.json({ id, body: parsed.data.body, expiresAt });
});

accounts.delete("/me/note", requireAuth, async (_req, res) => {
  const { error } = await sb.from("sc_notes").delete().eq("user_id", currentUserId(res));
  if (error) throw error;
  res.json({ ok: true });
});

accounts.get("/users/:id/profile", requireAuth, async (req, res) => {
  const id = String(req.params.id);
  if (!UUID.test(id)) {
    res.status(404).json({ error: "ユーザーが見つかりません。" });
    return;
  }
  const { data, error } = await sb
    .from("sc_users")
    .select("id, username, display_name, bio, contact, profile_url, avatar_path, cover_theme")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    res.status(404).json({ error: "ユーザーが見つかりません。" });
    return;
  }
  const friendship = await friendshipOf(currentUserId(res), id);
  const isFriend = friendship === "friend";
  const { data: note } = await sb
    .from("sc_notes")
    .select("id, body, expires_at")
    .eq("user_id", id)
    .maybeSingle();
  const activeNote = note && new Date(note.expires_at).getTime() > Date.now() ? note.body : null;
  const activeNoteId = activeNote ? (note as { id: string }).id : null;
  res.json({
    id: data.id,
    username: data.username,
    displayName: data.display_name,
    bio: data.bio,
    contact: data.contact ?? "",
    profileUrl: data.profile_url ?? "",
    hasAvatar: Boolean(data.avatar_path),
    coverTheme: data.cover_theme ?? "green",
    isFriend,
    friendship,
    note: activeNote,
    noteId: activeNoteId
  });
});

accounts.get("/realtime/token", requireAuth, (_req, res) => {
  const { token, expiresIn } = signRealtimeToken(currentUserId(res));
  res.json({ token, expiresIn, url: config.supabaseUrl, anonKey: config.supabaseAnonKey });
});
