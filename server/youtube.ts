import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "./auth.js";

// YouTube 検索: Invidious の API をサーバーから呼び、必要な項目だけ返す。
// 検索先を変えるときはここの INVIDIOUS_ORIGIN を直す。
const INVIDIOUS_ORIGIN = "https://yewtu.be";
const TIMEOUT_MS = 8000;
const RESULT_LIMIT = 20;
// 同じ検索語を短時間に何度も投げないよう、結果を少しだけ覚えておく
const CACHE_MS = 5 * 60 * 1000;
const CACHE_MAX = 200;

export type YouTubeHit = { videoId: string; title: string };

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const query = z.object({ q: z.string().trim().min(1).max(100) });
const cache = new Map<string, { at: number; hits: YouTubeHit[] }>();

const remember = (key: string, hits: YouTubeHit[]) => {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), hits });
};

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

  try {
    const url = `${INVIDIOUS_ORIGIN}/api/v1/search?type=video&q=${encodeURIComponent(q)}`;
    const upstream = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    if (!upstream.ok) throw new Error(`upstream ${upstream.status}`);
    const data: unknown = await upstream.json();

    // 動画だけを残し、videoId の形が正しいものだけ返す（それ以外の項目は捨てる）
    const hits: YouTubeHit[] = [];
    for (const item of Array.isArray(data) ? data : []) {
      if (!item || typeof item !== "object") continue;
      const { type, videoId, title } = item as Record<string, unknown>;
      if (type !== "video" || typeof videoId !== "string" || !VIDEO_ID.test(videoId)) continue;
      hits.push({ videoId, title: typeof title === "string" ? title.slice(0, 200) : "" });
      if (hits.length >= RESULT_LIMIT) break;
    }

    remember(q, hits);
    res.json(hits);
  } catch {
    res.status(502).json({ error: "検索に失敗しました。時間をおいてもう一度お試しください。" });
  }
});
