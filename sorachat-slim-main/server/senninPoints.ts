// 仙人アカウントのポイント（仕様書：/api/v1/points、/api/v1/points/adjust）
//
// ・ポイントを使うには、ユーザーが「ポイントの連携」で points:write を許可している必要がある。
// ・許可のときにもらった更新トークン（refresh_token）は、暗号化して sc_users に保存する。
//   使うたびに新しいものに入れ替わる（仕様どおり。古いものは使えなくなる）。
// ・加算・減算は必ず idempotency_key を付ける（二重に引かれないように）。
import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { config, senninApiBase } from "./config.js";
import { cookieBase, currentUserId, randomToken, requireAuth } from "./auth.js";
import { decryptText, encryptText } from "./crypto.js";
import { withKeyedLock } from "./keyedLock.js";
import { sb } from "./supabase.js";

export const senninPoints = Router();

export class PointsError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string
  ) {
    super(message);
  }
}

const basic = () => `Basic ${Buffer.from(`${config.sennin.clientId}:${config.sennin.clientSecret}`).toString("base64")}`;
const pointsReady = () => Boolean(config.sennin.clientId && config.sennin.authorizationUrl && config.sennin.tokenUrl && senninApiBase);

// 同じ購入を表す、仕様どおりの idempotency_key（英数字と _ . : - のみ、8〜64文字）
export const idempotencyKey = (...parts: string[]) => `sp_${crypto.createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 40)}`;

// ---- 連携 ----

// 連携の開始：points:write を含む許可を求める（管理者が付与していないと、仙人アカウント側で拒否される）
senninPoints.get("/sennin/points/link", requireAuth, (_req: Request, res: Response) => {
  const userId = currentUserId(res);
  if (!pointsReady()) {
    res.redirect(`${config.appOrigin}/?sennin_points=error&msg=${encodeURIComponent("ポイントの連携は、いまは準備中です。")}`);
    return;
  }
  const state = randomToken(24);
  const verifier = randomToken(48);
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  res.cookie("sc_oauth", `${state}.${verifier}.points.${userId}`, { ...cookieBase, maxAge: 10 * 60 * 1000 });
  const url = new URL(config.sennin.authorizationUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.sennin.clientId);
  url.searchParams.set("redirect_uri", config.sennin.redirectUri);
  url.searchParams.set("scope", config.sennin.pointsScope);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  res.redirect(url.toString());
});

export async function saveSenninPointsGrant(userId: string, refreshToken: string): Promise<void> {
  const { error } = await sb
    .from("sc_users")
    .update({ sennin_points_refresh: encryptText(refreshToken), sennin_points_linked_at: new Date().toISOString() })
    .eq("id", userId);
  if (error) throw new PointsError(500, "save", "ポイントの連携を保存できませんでした。");
}

senninPoints.post("/sennin/points/unlink", requireAuth, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = currentUserId(res);
    await sb.from("sc_users").update({ sennin_points_refresh: null, sennin_points_linked_at: null }).eq("id", userId);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// ---- トークン（使うたびに更新） ----

async function accessTokenFor(userId: string): Promise<string> {
  return withKeyedLock(`sennin-points:${userId}`, async () => {
    const { data } = await sb.from("sc_users").select("sennin_points_refresh").eq("id", userId).maybeSingle();
    const stored = (data as { sennin_points_refresh: string | null } | null)?.sennin_points_refresh;
    if (!stored) throw new PointsError(403, "not_linked", "ポイントを使うには、ポイントの連携が必要です。");
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
    if (config.sennin.clientSecret) headers.authorization = basic();
    const res = await fetch(config.sennin.tokenUrl, {
      method: "POST",
      headers,
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: decryptText(stored), client_id: config.sennin.clientId }),
      signal: AbortSignal.timeout(15_000)
    }).catch(() => {
      throw new PointsError(502, "upstream", "仙人アカウントに接続できませんでした。");
    });
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; error?: string };
    if (!res.ok || typeof body.access_token !== "string") {
      if (res.status === 400 || res.status === 401) {
        // 連携が取り消された、または期限が切れた：保存を消して、連携し直してもらう
        await sb.from("sc_users").update({ sennin_points_refresh: null }).eq("id", userId);
        throw new PointsError(401, "relink", "ポイントの連携が切れています。連携し直してください。");
      }
      throw new PointsError(502, "upstream", "仙人アカウントの応答が正しくありませんでした。");
    }
    // 更新トークンは入れ替わるので、新しいものを必ず保存する
    if (typeof body.refresh_token === "string") {
      await sb.from("sc_users").update({ sennin_points_refresh: encryptText(body.refresh_token) }).eq("id", userId);
    }
    return body.access_token;
  });
}

// ---- ポイントの加算・減算（仕様：/api/v1/points/adjust） ----

export async function adjustPoints(userId: string, amount: number, reason: string, key: string): Promise<{ points: number }> {
  const token = await accessTokenFor(userId);
  const res = await fetch(`${senninApiBase}/api/v1/points/adjust`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ amount, reason: reason.slice(0, 100), idempotency_key: key }),
    signal: AbortSignal.timeout(15_000)
  }).catch(() => {
    throw new PointsError(502, "upstream", "仙人アカウントに接続できませんでした。");
  });
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; points?: number; error?: string };
  if (res.ok && body.ok) return { points: Number(body.points ?? 0) };
  switch (body.error) {
    case "insufficient_points":
      throw new PointsError(409, "insufficient", "ポイントが足りません。");
    case "insufficient_scope":
      throw new PointsError(403, "scope", "ポイントを使う許可がまだ承認されていません。仙人アカウントの管理者にご確認ください。");
    case "invalid_token":
      throw new PointsError(401, "relink", "ポイントの連携が切れています。連携し直してください。");
    case "daily_limit_exceeded":
      throw new PointsError(429, "limit", "このアプリの1日のポイント上限に達しました。明日もう一度お試しください。");
    default:
      console.error(`[sennin-points] adjust が失敗しました: status=${res.status} error=${body.error ?? "?"}`);
      throw new PointsError(502, "upstream", "ポイントの処理に失敗しました。時間をおいてもう一度お試しください。");
  }
}

export async function currentPoints(userId: string): Promise<number> {
  const token = await accessTokenFor(userId);
  const res = await fetch(`${senninApiBase}/api/v1/points`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000)
  }).catch(() => {
    throw new PointsError(502, "upstream", "仙人アカウントに接続できませんでした。");
  });
  const body = (await res.json().catch(() => ({}))) as { points?: number };
  if (!res.ok || typeof body.points !== "number") throw new PointsError(502, "upstream", "残高を読めませんでした。");
  return body.points;
}

// ---- 設定画面用：仙人アカウントの情報 ----

senninPoints.get("/sennin/account", requireAuth, async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = currentUserId(res);
    const { data } = await sb
      .from("sc_users")
      .select("sennin_id, display_name, sennin_points_refresh, sennin_points_linked_at")
      .eq("id", userId)
      .maybeSingle();
    const row = data as { sennin_id: string | null; display_name: string; sennin_points_refresh: string | null; sennin_points_linked_at: string | null } | null;
    const senninId = row?.sennin_id ?? null;
    const pointsLinked = Boolean(row?.sennin_points_refresh);
    let points: number | null = null;
    let pointsError: string | null = null;
    if (pointsLinked) {
      try {
        points = await currentPoints(userId);
      } catch (error) {
        pointsError = error instanceof PointsError ? error.message : "残高を読めませんでした。";
      }
    }
    res.set("Cache-Control", "no-store");
    res.json({
      linked: Boolean(senninId),
      name: row?.display_name ?? null,
      // 仙人アカウントのIDは、末尾の4文字だけ見せる
      senninIdTail: senninId ? senninId.slice(-4) : null,
      pointsLinked,
      pointsLinkedAt: row?.sennin_points_linked_at ?? null,
      points,
      pointsError,
      pointsScopeLabel: "プロフィール・ポイント（使用・残高）"
    });
  } catch (error) {
    next(error);
  }
});

// 購入などで出たエラーを、画面に出せる形にする（スタンプ・ポイントの両方で使う）
senninPoints.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (error instanceof PointsError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  next(error);
});
