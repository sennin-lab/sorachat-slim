import { Router } from "express";
import { z } from "zod";
import { currentUserId, requireAuth } from "./auth.js";
import { sb } from "./supabase.js";

// /fordev から届くお問い合わせ・欲しい機能。管理者パネルで一覧を見る（管理用の API は admin.ts）
export const feedback = Router();
feedback.use("/feedback", requireAuth);

const feedbackInput = z.object({
  kind: z.enum(["contact", "feature"], { errorMap: () => ({ message: "種類を選んでください。" }) }),
  title: z.string().trim().min(1, "件名を入れてください。").max(80, "件名は80文字までです。"),
  body: z.string().trim().min(1, "内容を入れてください。").max(2000, "内容は2000文字までです。"),
  contact: z.string().trim().max(120, "連絡先は120文字までです。").optional().default("")
});

// 連打やいたずらを防ぐため、1時間に送れる件数を制限する
const HOURLY_LIMIT = 10;

feedback.post("/feedback", async (req, res) => {
  const parsed = feedbackInput.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "内容を確かめてください。" });
    return;
  }
  const me = currentUserId(res);
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count, error: countError } = await sb
    .from("sc_feedback")
    .select("id", { count: "exact", head: true })
    .eq("user_id", me)
    .gte("created_at", since);
  if (countError) throw countError;
  if ((count ?? 0) >= HOURLY_LIMIT) {
    res.status(429).json({ error: "送信が多すぎます。少し時間をおいてから送ってください。" });
    return;
  }
  const { error } = await sb.from("sc_feedback").insert({
    user_id: me,
    kind: parsed.data.kind,
    title: parsed.data.title,
    body: parsed.data.body,
    contact: parsed.data.contact || null
  });
  if (error) throw error;
  res.status(201).json({ ok: true });
});
