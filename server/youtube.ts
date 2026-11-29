import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "./auth.js";

// YouTube 検索設定
const INSTANCES_URL = "https://raw.githubusercontent.com/toka-kun/Education/refs/heads/main/apis/Invidious/yes.json";
const TIMEOUT_MS = 8000;
const RESULT_LIMIT = 20;

// キャッシュ設定
const CACHE_MS = 5 * 60 * 1000;
const CACHE_MAX = 200;
const INSTANCE_CACHE_MS = 30 * 60 * 1000; // インスタンスリストのキャッシュ（30分）

export type YouTubeHit = { videoId: string; title: string };

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const query = z.object({ q: z.string().trim().min(1).max(100) });
const cache = new Map<string, { at: number; hits: YouTubeHit[] }>();

// インスタンスリストのキャッシュ用
let cachedInstances: { at: number; list: string[] } | null = null;

/**
 * GitHub から Invidious のインスタンス一覧を取得する（キャッシュ付き）
 */
async function fetchInstances(): Promise<string[]> {
  const now = Date.now();
  if (cachedInstances && now - cachedInstances.at < INSTANCE_CACHE_MS) {
    return cachedInstances.list;
  }

  try {
    const res = await fetch(INSTANCES_URL, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Failed to fetch instances: ${res.status}`);
    const data = await res.json();

    if (Array.isArray(data) && data.every((item) => typeof item === "string")) {
      cachedInstances = { at: now, list: data };
      return data;
    }
  } catch (err) {
    console.warn("Failed to fetch instance list, using fallback:", err);
  }

  // 万が一取得に失敗した場合のフォールバック
  return cachedInstances?.list || ["https://yewtu.be"];
}

const remember = (key: string, hits: YouTubeHit[]) => {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), hits });
};

/**
 * 指定された単一のオリジンに対して検索リクエストを投げる
 */
async function searchSingle(origin: string, q: string): Promise<YouTubeHit[]> {
  const url = `${origin}/api/v1/search?type=video&q=${encodeURIComponent(q)}`;
  const upstream = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!upstream.ok) throw new Error(`upstream ${upstream.status}`);
  const data: unknown = await upstream.json();

  const hits: YouTubeHit[] = [];
  for (const item of Array.isArray(data) ? data : []) {
    if (!item || typeof item !== "object") continue;
    const { type, videoId, title } = item as Record<string, unknown>;
    if (type !== "video" || typeof videoId !== "string" || !VIDEO_ID.test(videoId)) continue;
    hits.push({ videoId, title: typeof title === "string" ? title.slice(0, 200) : "" });
    if (hits.length >= RESULT_LIMIT) break;
  }
  return hits;
}

export const youtube = Router();
youtube.use("/youtube", requireAuth);

youtube.get("/youtube/search", async (req, res) => {
  const parsed = query.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "検索する言葉を入れてください。" });
    return;
  }
  const q = parsed.data.q;

  const cached = cache.get(q);
  if (cached && Date.now() - cached.at < CACHE_MS) {
    res.json(cached.hits);
    return;
  }

  const origins = await fetchInstances();
  if (origins.length === 0) {
    res.status(502).json({ error: "利用可能な検索サーバーが見つかりませんでした。" });
    return;
  }

  // すべてのインスタンスに対して並列でリクエストを送り、最初に成功した結果を採用する
  // （もしすべて失敗した場合は catch に落ちる）
  try {
    const promises = origins.map((origin) => searchSingle(origin, q));
    const hits = await Promise.any(promises);

    remember(q, hits);
    res.json(hits);
  } catch {
    res.status(502).json({ error: "検索に失敗しました。時間をおいてもう一度お試しください。" });
  }
});
