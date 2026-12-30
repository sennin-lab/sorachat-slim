// スタンプマーケット（購入・販売・鍵の配布）。画像そのものは Workers（stamp-market-worker）が持つ。
//
// 安全の考え方
// ・鍵（パックの復号キー）は「購入した人」か「チャットで送られてきた人」だけに渡す。
// ・鍵は no-store で返す。画像（暗号化されたもの・見本）は、このサーバーが Workers から中継する。
// ・購入のポイント消費は仙人アカウント側で行う。二重に引かれないよう、同じ購入には同じ idempotency_key を付ける。
// ・販売者のポイント入金は STAMP_SELLER_PERCENT の割合で行う（既定 0）。
import { randomUUID } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { currentUserId, requireAuth } from "./auth.js";
import { config, stampMarketConfig as market } from "./config.js";
import { sb } from "./supabase.js";
import { ensurePreviews } from "./previews.js";
import { adjustPoints, idempotencyKey, PointsError } from "./senninPoints.js";

export const stampMarket = Router();
stampMarket.use("/stamp-market", requireAuth);

export const PACK_REF = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/([a-z0-9_-]{1,40})$/;
const MAX_PACK_PRICE = 10000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ITEMS = 20;
const ITEM_DATA_CHARS = 420_000; // base64 で 300KB 強（1枚 300KB まで）

class MarketError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}

type PackMeta = {
  id: string;
  name: string;
  description: string;
  price: number;
  seller_id: string;
  seller_name: string;
  version: number;
  items: { id: string; name: string; preview?: boolean }[];
};

// ---- Workers との通信 ----

async function worker(path: string, init: RequestInit = {}): Promise<globalThis.Response> {
  if (!market.workerUrl || !market.internalToken) throw new MarketError(503, "スタンプマーケットは準備中です。");
  return fetch(`${market.workerUrl}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${market.internalToken}`, "content-type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(20_000)
  }).catch(() => {
    throw new MarketError(502, "スタンプの保存先に接続できませんでした。");
  });
}

type AdminRow = { pack_id: string; name: string | null; description: string | null; price: number | null; hidden: boolean };

// 保存先の一覧に、出品した人がこの画面で変えた設定（名前・紹介・価格・一覧からの削除）を重ねる。
// 画像そのものは変えない（画像の差し替えは、暗号化して保存し直す必要があるため）。
let listCache: { at: number; packs: PackMeta[] } | null = null;
// 一覧から外している商品（買った人は、引き続き使える）
let hiddenIds = new Set<string>();

// 一覧（一覧から外した商品も含む）。60秒だけ覚える
async function loadAll(force = false): Promise<PackMeta[]> {
  if (!force && listCache && Date.now() - listCache.at < 60_000) return listCache.packs;
  const res = await worker("/v1/internal/packs");
  if (!res.ok) throw new MarketError(502, "スタンプ一覧を読めませんでした。");
  const data = (await res.json()) as { packs: PackMeta[] };
  const { data: rows, error } = await sb.from("sc_stamp_pack_admin").select("pack_id, name, description, price, hidden");
  if (error) console.error("[stamp-market] 商品の設定を読めませんでした（supabase/18_stamp_pack_admin.sql を実行してください）", error.message);
  const admin = new Map(((rows ?? []) as AdminRow[]).map((r) => [r.pack_id, r]));
  hiddenIds = new Set([...admin.values()].filter((r) => r.hidden).map((r) => r.pack_id));
  const packs = data.packs.map((pack) => {
    const a = admin.get(pack.id);
    if (!a) return pack;
    return { ...pack, name: a.name ?? pack.name, description: a.description ?? pack.description, price: a.price ?? pack.price };
  });
  listCache = { at: Date.now(), packs };
  return packs;
}

// 販売中（一覧から外していない）の商品
async function allPacks(force = false): Promise<PackMeta[]> {
  return (await loadAll(force)).filter((p) => !hiddenIds.has(p.id));
}

// 商品を一つ探す（一覧から外した商品も含む。買った人が鍵や画像を受け取るため）
async function findPack(id: string): Promise<PackMeta | null> {
  const cached = (await loadAll()).find((p) => p.id === id);
  if (cached) return cached;
  // 一覧になければ、最新の一覧をもう一度取る（登録直後のパック）
  return (await loadAll(true)).find((p) => p.id === id) ?? null;
}

async function senninIdOf(userId: string): Promise<string | null> {
  const { data } = await sb.from("sc_users").select("sennin_id").eq("id", userId).maybeSingle();
  return (data as { sennin_id: string | null } | null)?.sennin_id ?? null;
}

async function ownsPack(userId: string, packId: string): Promise<boolean> {
  const { data } = await sb.from("sc_stamp_purchases").select("pack_id").eq("pack_id", packId).eq("user_id", userId).maybeSingle();
  return Boolean(data);
}

async function receivedPack(userId: string, packId: string): Promise<boolean> {
  const { data } = await sb.from("sc_stamp_grants").select("pack_id").eq("pack_id", packId).eq("user_id", userId).maybeSingle();
  return Boolean(data);
}

// ---- 送信のときの確認（dm.ts から呼ぶ） ----

// "パックID/画像ID" の形なら、その参照を返す。普通のスタンプ（番号だけ）なら null
export function parseStampRef(stampId: string): { packId: string; itemId: string } | null {
  const m = PACK_REF.exec(stampId);
  return m ? { packId: m[1], itemId: m[2] } : null;
}

// 送ってよいか。購入していて、そのパックに入っている画像だけ送れる
export async function checkStampRef(userId: string, ref: { packId: string; itemId: string }): Promise<"ok" | "forbidden" | "missing"> {
  const pack = await findPack(ref.packId);
  if (!pack || !pack.items.some((i) => i.id === ref.itemId)) return "missing";
  if (!(await ownsPack(userId, ref.packId))) return "forbidden";
  return "ok";
}

// 送ったチャットの相手（自分以外）に、鍵を受け取る許可を出す。送信の前に呼ぶ（受け取る人が取りに行く前に許可を出しておくため）
export async function grantStampPack(packId: string, userIds: string[]): Promise<void> {
  const rows = [...new Set(userIds)].map((user_id) => ({ pack_id: packId, user_id }));
  if (rows.length === 0) return;
  const { error } = await sb.from("sc_stamp_grants").upsert(rows, { onConflict: "pack_id,user_id", ignoreDuplicates: true });
  if (error) console.error("[stamp-market] 送付の許可を保存できませんでした", error.message);
}

// ---- 経路 ----

// 評価の集計（パックごとの平均と件数）
async function ratingsFor(packIds: string[]): Promise<Map<string, { average: number; count: number }>> {
  const out = new Map<string, { average: number; count: number }>();
  if (packIds.length === 0) return out;
  const { data } = await sb.from("sc_stamp_reviews").select("pack_id, rating").in("pack_id", packIds);
  const sums = new Map<string, { total: number; count: number }>();
  for (const row of (data ?? []) as { pack_id: string; rating: number }[]) {
    const cur = sums.get(row.pack_id) ?? { total: 0, count: 0 };
    cur.total += row.rating;
    cur.count += 1;
    sums.set(row.pack_id, cur);
  }
  for (const [id, v] of sums) out.set(id, { average: Math.round((v.total / v.count) * 10) / 10, count: v.count });
  return out;
}

// 一覧（販売者のIDは出さない）。買えるか・持っているか・評価を、この人向けに付ける
stampMarket.get("/stamp-market/packs", async (_req, res, next) => {
  try {
    const me = currentUserId(res);
    const packs = await allPacks();
    const { data } = await sb.from("sc_stamp_purchases").select("pack_id").eq("user_id", me);
    const owned = new Set((data ?? []).map((r) => (r as { pack_id: string }).pack_id));
    const ratings = await ratingsFor(packs.map((p) => p.id));
    res.set("Cache-Control", "no-store");
    res.json({
      packs: packs.map(({ seller_id, ...pack }) => ({
        ...pack,
        owned: owned.has(pack.id),
        mine: seller_id === me,
        rating: ratings.get(pack.id) ?? { average: 0, count: 0 }
      }))
    });
  } catch (error) {
    next(error);
  }
});

// 商品詳細（紹介・画像の一覧・評価・自分の評価）
stampMarket.get("/stamp-market/packs/:id", async (req, res, next) => {
  try {
    const me = currentUserId(res);
    const packId = String(req.params.id);
    if (!UUID.test(packId)) throw new MarketError(404, "商品が見つかりません。");
    const pack = await findPack(packId);
    if (!pack) throw new MarketError(404, "商品が見つかりません。");
    if (hiddenIds.has(packId) && pack.seller_id !== me && !(await ownsPack(me, packId))) throw new MarketError(404, "商品が見つかりません。");
    const owned = await ownsPack(me, packId);
    const ratings = await ratingsFor([packId]);
    const { data: mine } = await sb.from("sc_stamp_reviews").select("rating, comment").eq("pack_id", packId).eq("user_id", me).maybeSingle();
    const { data: seller } = await sb.from("sc_users").select("display_name").eq("id", pack.seller_id).maybeSingle();
    const { seller_id, ...rest } = pack;
    res.set("Cache-Control", "no-store");
    res.json({
      ...rest,
      sellerName: (seller as { display_name?: string } | null)?.display_name ?? pack.seller_name,
      sellerId: seller_id,
      owned,
      mine: seller_id === me,
      rating: ratings.get(packId) ?? { average: 0, count: 0 },
      myReview: (mine as { rating: number; comment: string } | null) ?? null,
    });
  } catch (error) {
    next(error);
  }
});

// 評価の一覧（新しい順・名前付き）
stampMarket.get("/stamp-market/packs/:id/reviews", async (req, res, next) => {
  try {
    const packId = String(req.params.id);
    if (!UUID.test(packId)) throw new MarketError(404, "商品が見つかりません。");
    const { data } = await sb
      .from("sc_stamp_reviews")
      .select("user_id, rating, comment, created_at")
      .eq("pack_id", packId)
      .order("created_at", { ascending: false })
      .limit(100);
    const rows = (data ?? []) as { user_id: string; rating: number; comment: string; created_at: string }[];
    const ids = [...new Set(rows.map((r) => r.user_id))];
    const names = new Map<string, string>();
    if (ids.length) {
      const { data: users } = await sb.from("sc_users").select("id, display_name").in("id", ids);
      for (const u of (users ?? []) as { id: string; display_name: string }[]) names.set(u.id, u.display_name);
    }
    res.set("Cache-Control", "no-store");
    res.json({
      reviews: rows.map((r) => ({ name: names.get(r.user_id) ?? "ユーザー", rating: r.rating, comment: r.comment, createdAt: r.created_at }))
    });
  } catch (error) {
    next(error);
  }
});

// 評価の投稿（購入した人だけ。自分の商品には付けられない。付け直しできる）
const reviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(300)
});
stampMarket.post("/stamp-market/packs/:id/reviews", async (req, res, next) => {
  try {
    const me = currentUserId(res);
    const packId = String(req.params.id);
    if (!UUID.test(packId)) throw new MarketError(404, "商品が見つかりません。");
    const pack = await findPack(packId);
    if (!pack) throw new MarketError(404, "商品が見つかりません。");
    if (pack.seller_id === me) throw new MarketError(403, "自分の商品には評価を付けられません。");
    if (!(await ownsPack(me, packId))) throw new MarketError(403, "購入した人だけが評価できます。");
    const parsed = reviewSchema.safeParse(req.body);
    if (!parsed.success) throw new MarketError(400, "評価は1〜5、コメントは300文字までです。");
    const { error } = await sb.from("sc_stamp_reviews").upsert(
      { pack_id: packId, user_id: me, rating: parsed.data.rating, comment: parsed.data.comment, updated_at: new Date().toISOString() },
      { onConflict: "pack_id,user_id" }
    );
    if (error) throw new MarketError(500, "評価を保存できませんでした。");
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// 作者ページ：作者の名前と、その人の商品
stampMarket.get("/stamp-market/authors/:id", async (req, res, next) => {
  try {
    const authorId = String(req.params.id);
    if (!UUID.test(authorId)) throw new MarketError(404, "作者が見つかりません。");
    const { data: author } = await sb.from("sc_users").select("id, display_name").eq("id", authorId).maybeSingle();
    if (!author) throw new MarketError(404, "作者が見つかりません。");
    const packs = (await allPacks()).filter((p) => p.seller_id === authorId);
    const ratings = await ratingsFor(packs.map((p) => p.id));
    const me = currentUserId(res);
    const { data: owned } = await sb.from("sc_stamp_purchases").select("pack_id").eq("user_id", me);
    const ownedSet = new Set((owned ?? []).map((r) => (r as { pack_id: string }).pack_id));
    res.set("Cache-Control", "no-store");
    res.json({
      author: { id: authorId, name: (author as { display_name: string }).display_name },
      packs: packs.map(({ seller_id, ...pack }) => ({
        ...pack,
        owned: ownedSet.has(pack.id),
        mine: seller_id === me,
        rating: ratings.get(pack.id) ?? { average: 0, count: 0 }
      }))
    });
  } catch (error) {
    next(error);
  }
});

// 購入した人のパック一覧（ダウンロードの状態は端末側で持つ）
stampMarket.get("/stamp-market/me", async (_req, res, next) => {
  try {
    const me = currentUserId(res);
    const { data } = await sb.from("sc_stamp_purchases").select("pack_id").eq("user_id", me);
    res.set("Cache-Control", "no-store");
    res.json({ owned: (data ?? []).map((r) => (r as { pack_id: string }).pack_id) });
  } catch (error) {
    next(error);
  }
});

// 購入：仙人アカウントのポイントを減算（adjust）してから、購入の記録を作る
stampMarket.post("/stamp-market/packs/:id/purchase", async (req, res, next) => {
  try {
    const me = currentUserId(res);
    const packId = String(req.params.id);
    const pack = await findPack(packId);
    if (!pack) throw new MarketError(404, "スタンプが見つかりません。");
    if (hiddenIds.has(packId) && pack.seller_id !== me && !(await ownsPack(me, packId))) {
      throw new MarketError(404, "このスタンプは、いまは販売していません。");
    }
    if (await ownsPack(me, packId)) {
      res.json({ ok: true, owned: true });
      return;
    }
    const isSeller = pack.seller_id === me;
    const free = pack.price <= 0 || isSeller;
    const key = idempotencyKey("stamp-purchase", pack.id, me);
    if (!free) await adjustPoints(me, -pack.price, `スタンプ購入: ${pack.name}`, key);

    const { error } = await sb.from("sc_stamp_purchases").insert({ pack_id: pack.id, user_id: me, price: free ? 0 : pack.price });
    if (error && error.code !== "23505") {
      // 記録できなかったら、引いたポイントを戻す（戻しも同じ購入の一部として、別のキーで一度だけ）
      if (!free) await adjustPoints(me, pack.price, `スタンプ購入の取り消し: ${pack.name}`, `${key}r`).catch((e) => console.error("[stamp-market] 返金に失敗", e));
      throw new MarketError(500, "購入の記録に失敗しました。ポイントは戻しました。");
    }

    // 販売者へ入金（割合は設定。販売者がポイントを連携しているときだけ）
    const share = Math.floor((pack.price * market.sellerPercent) / 100);
    if (!free && share > 0) {
      await adjustPoints(pack.seller_id, share, `スタンプ販売: ${pack.name}`, idempotencyKey("stamp-sale", pack.id, me)).catch((err) =>
        console.error("[stamp-market] 販売者への入金をスキップしました", err instanceof Error ? err.message : err)
      );
    }
    res.json({ ok: true, owned: true });
  } catch (error) {
    next(error);
  }
});

// 鍵：購入した人、またはチャットで送られてきた人だけ。鍵は保存しない（no-store）
stampMarket.get("/stamp-market/packs/:id/key", async (req, res, next) => {
  try {
    const me = currentUserId(res);
    const packId = String(req.params.id);
    if (!/^[0-9a-f-]{36}$/i.test(packId)) throw new MarketError(404, "スタンプが見つかりません。");
    const pack = await findPack(packId);
    if (!pack) throw new MarketError(404, "スタンプが見つかりません。");
    // 出品した本人、購入した人、送られた人だけ鍵をもらえる
    const allowed = pack.seller_id === me || (await ownsPack(me, packId)) || (await receivedPack(me, packId));
    if (!allowed) throw new MarketError(403, "このスタンプを使う権利がありません。購入するか、送ってもらってください。");
    const keyRes = await worker(`/v1/internal/packs/${packId}/key`);
    if (!keyRes.ok) throw new MarketError(502, "スタンプを読めませんでした。");
    const data = (await keyRes.json()) as { id: string; name: string; version: number; key: string };
    res.set("Cache-Control", "no-store");
    res.json({ id: data.id, name: data.name, version: data.version, key: data.key });
  } catch (error) {
    next(error);
  }
});

// 暗号化された画像の束を、このサーバー経由で返す（購入した人・送られた人・出品した人だけ）。
// 中身は暗号文なので、鍵を持たない人には読めない
stampMarket.get("/stamp-market/packs/:id/v/:version/bundle", async (req, res, next) => {
  try {
    const packId = String(req.params.id);
    const version = Number(req.params.version);
    if (!UUID.test(packId) || !Number.isInteger(version) || version < 1) throw new MarketError(404, "スタンプが見つかりません。");
    const me = currentUserId(res);
    const pack = await findPack(packId);
    if (!pack) throw new MarketError(404, "スタンプが見つかりません。");
    const allowed = pack.seller_id === me || (await ownsPack(me, packId)) || (await receivedPack(me, packId));
    if (!allowed) throw new MarketError(403, "このスタンプを使う権利がありません。");
    if (!market.workerUrl) throw new MarketError(503, "スタンプマーケットは準備中です。");
    const upstream = await fetch(`${market.workerUrl}/v1/packs/${packId}/v/${version}/bundle`, { signal: AbortSignal.timeout(20_000) }).catch(() => {
      throw new MarketError(502, "スタンプの画像を取得できませんでした。");
    });
    if (upstream.status === 404) throw new MarketError(404, "スタンプが見つかりません。");
    if (!upstream.ok) throw new MarketError(502, "スタンプの画像を取得できませんでした。");
    res.set("Cache-Control", "private, max-age=86400");
    res.type("application/json").send(Buffer.from(await upstream.arrayBuffer()));
  } catch (error) {
    next(error);
  }
});

// 販売：仙人アカウントと連携している人なら、画像を暗号化して登録できる。画像は1枚 300KB まで
const sellSchema = z.object({
  name: z.string().trim().min(1).max(40),
  description: z.string().trim().max(500).optional().default(""),
  price: z.number().int().min(0).max(MAX_PACK_PRICE),
  items: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9_-]{1,40}$/),
        name: z.string().trim().min(1).max(20),
        mime: z.enum(["image/webp", "image/png", "image/jpeg", "image/gif"]),
        data: z.string().min(4).max(ITEM_DATA_CHARS),
        // 見本（小さく縮めた画像。暗号化しないで公開する）
        preview: z.string().min(4).max(110_000).optional()
      })
    )
    .min(1)
    .max(MAX_ITEMS)
});

stampMarket.post("/stamp-market/packs", async (req, res, next) => {
  try {
    const me = currentUserId(res);
    const parsed = sellSchema.safeParse(req.body);
    if (!parsed.success) throw new MarketError(400, "内容が正しくありません（画像は1枚 300KB まで・最大20枚）。");
    const senninId = await senninIdOf(me);
    if (!senninId) throw new MarketError(403, "仙人アカウントと連携してから販売してください。");
    const { data: profile } = await sb.from("sc_users").select("display_name").eq("id", me).maybeSingle();
    const id = randomUUID();
    const created = await worker("/v1/internal/packs", {
      method: "POST",
      body: JSON.stringify({
        id,
        name: parsed.data.name,
        description: parsed.data.description,
        price: parsed.data.price,
        sellerId: me,
        sellerName: String((profile as { display_name?: string } | null)?.display_name ?? "ユーザー").slice(0, 60),
        items: parsed.data.items
      })
    });
    if (!created.ok) {
      const body = (await created.json().catch(() => ({}))) as { error?: string };
      throw new MarketError(created.status === 409 ? 409 : 502, body.error ?? "登録できませんでした。");
    }
    listCache = null;
    res.status(201).json({ id, name: parsed.data.name, price: parsed.data.price });
  } catch (error) {
    next(error);
  }
});

// 見本の画像を、このサーバー経由で返す。
// 見本は暗号化しない小さい画像で、購入前から誰でも見られるもの。版の番号つきなので長く覚えてよい
stampMarket.get("/stamp-market/preview/:packId/:version/:itemId", async (req, res, next) => {
  try {
    const packId = String(req.params.packId);
    const itemId = String(req.params.itemId);
    const version = Number(req.params.version);
    if (!UUID.test(packId) || !/^[a-z0-9_-]{1,40}$/.test(itemId) || !Number.isInteger(version) || version < 1) {
      throw new MarketError(404, "見本が見つかりません。");
    }
    if (!market.workerUrl) throw new MarketError(503, "スタンプマーケットは準備中です。");
    const fetchPreview = () =>
      fetch(`${market.workerUrl}/v1/packs/${packId}/v/${version}/preview/${itemId}`, { signal: AbortSignal.timeout(15_000) }).catch(() => {
        throw new MarketError(502, "見本を取得できませんでした。");
      });
    let upstream = await fetchPreview();
    if (upstream.status === 404) {
      // 見本がまだ無い（古い商品など）：サーバーで作ってから、もう一度取る
      const pack = await findPack(packId);
      if (pack && pack.items.some((i) => i.id === itemId)) {
        await ensurePreviews(packId).catch((error) => console.error("[stamp-preview]", error));
        listCache = null;
        upstream = await fetchPreview();
      }
    }
    if (upstream.status === 404) throw new MarketError(404, "見本がありません。");
    if (!upstream.ok) throw new MarketError(502, "見本を取得できませんでした。");
    const bytes = Buffer.from(await upstream.arrayBuffer());
    res.set("Content-Type", "image/webp");
    res.set("Cache-Control", "private, max-age=86400");
    res.send(bytes);
  } catch (error) {
    next(error);
  }
});

// 出品した人の商品一覧（一覧から外したものも含む。購入数つき。購入した本人は数えない）
stampMarket.get("/stamp-market/mine", async (_req, res, next) => {
  try {
    const me = currentUserId(res);
    const mine = (await loadAll()).filter((p) => p.seller_id === me);
    const ids = mine.map((p) => p.id);
    const sales = new Map<string, number>();
    if (ids.length) {
      const { data } = await sb.from("sc_stamp_purchases").select("pack_id, user_id").in("pack_id", ids);
      for (const row of (data ?? []) as { pack_id: string; user_id: string }[]) {
        if (row.user_id === me) continue;
        sales.set(row.pack_id, (sales.get(row.pack_id) ?? 0) + 1);
      }
    }
    res.set("Cache-Control", "no-store");
    res.json({
      packs: mine.map(({ seller_id, ...pack }) => ({ ...pack, hidden: hiddenIds.has(pack.id), sales: sales.get(pack.id) ?? 0 }))
    });
  } catch (error) {
    next(error);
  }
});

// 商品の変更（名前・紹介・価格・一覧に出すか）。出品した本人だけ。買った人の購入には影響しない
const manageSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  description: z.string().trim().max(500).optional(),
  price: z.number().int().min(0).max(MAX_PACK_PRICE).optional(),
  hidden: z.boolean().optional()
});

async function setPackAdmin(me: string, packId: string, change: { name?: string; description?: string; price?: number; hidden?: boolean }) {
  if (!UUID.test(packId)) throw new MarketError(404, "商品が見つかりません。");
  const pack = await findPack(packId);
  if (!pack) throw new MarketError(404, "商品が見つかりません。");
  if (pack.seller_id !== me) throw new MarketError(403, "自分の商品だけ変えられます。");
  const saved = {
    name: change.name ?? pack.name,
    description: change.description ?? pack.description ?? "",
    price: change.price ?? pack.price,
    hidden: change.hidden ?? hiddenIds.has(packId)
  };
  const { error } = await sb
    .from("sc_stamp_pack_admin")
    .upsert({ pack_id: packId, ...saved, updated_at: new Date().toISOString() }, { onConflict: "pack_id" });
  if (error) throw new MarketError(500, "変更を保存できませんでした。");
  listCache = null;
  return saved;
}

stampMarket.patch("/stamp-market/packs/:id", async (req, res, next) => {
  try {
    const parsed = manageSchema.safeParse(req.body);
    if (!parsed.success) throw new MarketError(400, "内容が正しくありません（名前は1〜40文字、価格は0〜10000の整数）。");
    const saved = await setPackAdmin(currentUserId(res), String(req.params.id), parsed.data);
    res.json({ ok: true, ...saved });
  } catch (error) {
    next(error);
  }
});

// 削除：一覧から外す。買った人は今までどおり使える。PATCH で hidden を false にすると、もう一度出せる
stampMarket.delete("/stamp-market/packs/:id", async (req, res, next) => {
  try {
    await setPackAdmin(currentUserId(res), String(req.params.id), { hidden: true });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// このルーターのエラーは、画面に出せる文言の JSON にする
stampMarket.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (error instanceof MarketError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  if (error instanceof PointsError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  next(error);
});
