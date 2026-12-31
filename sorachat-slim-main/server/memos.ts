import { Router } from "express";
import { z } from "zod";
import { currentUserId, requireAuth } from "./auth.js";
import { decryptText, encryptText } from "./crypto.js";
import { UUID } from "./messages.js";
import { sb } from "./supabase.js";

// メモ：自分だけが見られる個人のメモ。本文は保存時に暗号化する
export const memos = Router();
memos.use("/memos", requireAuth);

const memoInput = z.object({
  body: z.string().trim().min(1, "メモの内容を入れてください。").max(2000, "メモは2000文字までです。")
});

type MemoRow = { id: string; body: string; created_at: string; updated_at: string };

const view = (row: MemoRow) => ({
  id: row.id,
  body: decryptText(row.body) ?? "",
  createdAt: row.created_at,
  updatedAt: row.updated_at
});

memos.get("/memos", async (_req, res) => {
  const me = currentUserId(res);
  const { data, error } = await sb
    .from("sc_memos")
    .select("id, body, created_at, updated_at")
    .eq("user_id", me)
    .order("updated_at", { ascending: false })
    .limit(500);
  if (error) throw error;
  res.set("Cache-Control", "no-store");
  res.json({ memos: ((data ?? []) as MemoRow[]).map(view) });
});

memos.post("/memos", async (req, res) => {
  const parsed = memoInput.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "メモの内容を確かめてください。" });
    return;
  }
  const me = currentUserId(res);
  const { data, error } = await sb
    .from("sc_memos")
    .insert({ user_id: me, body: encryptText(parsed.data.body) })
    .select("id, body, created_at, updated_at")
    .single();
  if (error) throw error;
  res.status(201).json(view(data as MemoRow));
});

memos.put("/memos/:id", async (req, res) => {
  const id = String(req.params.id);
  if (!UUID.test(id)) {
    res.status(404).json({ error: "メモが見つかりません。" });
    return;
  }
  const parsed = memoInput.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "メモの内容を確かめてください。" });
    return;
  }
  const me = currentUserId(res);
  const { data, error } = await sb
    .from("sc_memos")
    .update({ body: encryptText(parsed.data.body), updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", me)
    .select("id, body, created_at, updated_at")
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    res.status(404).json({ error: "メモが見つかりません。" });
    return;
  }
  res.json(view(data as MemoRow));
});

memos.delete("/memos/:id", async (req, res) => {
  const id = String(req.params.id);
  if (!UUID.test(id)) {
    res.status(404).json({ error: "メモが見つかりません。" });
    return;
  }
  const me = currentUserId(res);
  const { error } = await sb.from("sc_memos").delete().eq("id", id).eq("user_id", me);
  if (error) throw error;
  res.json({ ok: true });
});
