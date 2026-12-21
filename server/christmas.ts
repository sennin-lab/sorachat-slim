// クリスマスイベント（2026年12月22日〜2027年1月7日）
//
// ・特別ルーム：友だちを集めて作るグループ。ルームの中で行った連打バトルの得点が、イベントのランキングに入る。
// ・予定（匿名）：名前を出さずに、会いたい日時と場所を書いて出す。ほかの人は「行けます／まだ分からない」だけ押せる。
//   誰が押したかは、どの人にも見せない（投稿した本人も、自分の回答しか見えない）。
// ・ランキング：特別ルームでの連打の合計。
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { currentUserId, requireAuth } from "./auth.js";
import { UUID, membership } from "./messages.js";
import { sb } from "./supabase.js";

export const christmas = Router();
christmas.use("/christmas", requireAuth);

export const CHRISTMAS = {
  startsAt: "2026-12-22T00:00:00+09:00",
  endsAt: "2027-01-08T00:00:00+09:00"
};
const START = Date.parse(CHRISTMAS.startsAt);
const END = Date.parse(CHRISTMAS.endsAt);

export function christmasActive(now = Date.now()): boolean {
  return now >= START && now < END;
}

class EventError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}

// 短い時間に何度も書かれないように（1人あたり、時間の枠の中で max 回まで）
const hits = new Map<string, number[]>();
function allow(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

function requireActive() {
  if (!christmasActive()) throw new EventError(403, "クリスマスイベントは12月22日から始まります。");
}

// ---- 状態 ----

christmas.get("/christmas/status", async (_req, res, next) => {
  try {
    const me = currentUserId(res);
    const { data: rows, error } = await sb
      .from("sc_christmas_scores")
      .select("user_id, points")
      .gte("created_at", CHRISTMAS.startsAt);
    if (error) throw error;
    const totals = new Map<string, number>();
    for (const row of (rows ?? []) as { user_id: string; points: number }[]) {
      totals.set(row.user_id, (totals.get(row.user_id) ?? 0) + row.points);
    }
    const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
    const ids = ranked.map(([id]) => id);
    const names = new Map<string, string>();
    if (ids.length) {
      const { data: users } = await sb.from("sc_users").select("id, display_name").in("id", ids);
      for (const u of (users ?? []) as { id: string; display_name: string }[]) names.set(u.id, u.display_name);
    }
    res.set("Cache-Control", "no-store");
    res.json({
      active: christmasActive(),
      startsAt: CHRISTMAS.startsAt,
      endsAt: CHRISTMAS.endsAt,
      myPoints: totals.get(me) ?? 0,
      ranking: ranked.map(([id, points], i) => ({ rank: i + 1, name: names.get(id) ?? "名無し", points, me: id === me }))
    });
  } catch (error) {
    next(error);
  }
});

// ---- 特別ルーム ----

christmas.get("/christmas/rooms", async (_req, res, next) => {
  try {
    const me = currentUserId(res);
    const { data: mine } = await sb.from("sc_members").select("conversation_id").eq("user_id", me);
    const ids = ((mine ?? []) as { conversation_id: string }[]).map((r) => r.conversation_id);
    if (!ids.length) {
      res.json({ rooms: [] });
      return;
    }
    const { data: rooms } = await sb.from("sc_christmas_rooms").select("conversation_id, created_at").in("conversation_id", ids);
    const roomIds = ((rooms ?? []) as { conversation_id: string }[]).map((r) => r.conversation_id);
    if (!roomIds.length) {
      res.json({ rooms: [] });
      return;
    }
    const { data: convs } = await sb.from("sc_conversations").select("id, title").in("id", roomIds);
    const titles = new Map(((convs ?? []) as { id: string; title: string | null }[]).map((c) => [c.id, c.title ?? ""]));
    res.set("Cache-Control", "no-store");
    res.json({ rooms: roomIds.map((id) => ({ conversationId: id, title: titles.get(id) ?? "" })) });
  } catch (error) {
    next(error);
  }
});

const roomSchema = z.object({ conversationId: z.string().regex(UUID) });

// 作ったグループを「クリスマスルーム」として登録する（作った人は会員であること）
christmas.post("/christmas/rooms", async (req, res, next) => {
  try {
    requireActive();
    const me = currentUserId(res);
    const parsed = roomSchema.safeParse(req.body);
    if (!parsed.success) throw new EventError(400, "ルームを選んでください。");
    if (!allow(`room:${me}`, 10, 10 * 60_000)) throw new EventError(429, "少し待ってから、もう一度お試しください。");
    const member = await membership(parsed.data.conversationId, me);
    if (!member) throw new EventError(404, "ルームが見つかりません。");
    const { error } = await sb
      .from("sc_christmas_rooms")
      .upsert({ conversation_id: parsed.data.conversationId, created_by: me }, { onConflict: "conversation_id" });
    if (error) throw error;
    res.status(201).json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// 連打バトルの結果を、クリスマスルームのときだけ得点にする。ゲームが終わったときに一度だけ呼ばれる
export async function recordChristmasTap(conversationId: string, messageId: string, counts: Record<string, number>): Promise<void> {
  if (!christmasActive()) return;
  const { data: room } = await sb.from("sc_christmas_rooms").select("conversation_id").eq("conversation_id", conversationId).maybeSingle();
  if (!room) return;
  const rows = Object.entries(counts)
    .filter(([, points]) => points > 0)
    .map(([userId, points]) => ({ message_id: messageId, conversation_id: conversationId, user_id: userId, points }));
  if (!rows.length) return;
  // 同じゲームの得点は一度だけ入る（message_id と user_id の組で重複を防ぐ）
  const { error } = await sb.from("sc_christmas_scores").upsert(rows, { onConflict: "message_id,user_id", ignoreDuplicates: true });
  if (error) console.error("[christmas] score save failed", error);
}

// ---- 予定（匿名） ----

type PlanRow = { id: string; user_id: string; body: string; when_text: string; place: string; created_at: string };

christmas.get("/christmas/plans", async (_req, res, next) => {
  try {
    const me = currentUserId(res);
    const { data: plans, error } = await sb
      .from("sc_christmas_plans")
      .select("id, user_id, body, when_text, place, created_at")
      .eq("deleted", false)
      .order("created_at", { ascending: false })
      .limit(60);
    if (error) throw error;
    const list = (plans ?? []) as PlanRow[];
    const ids = list.map((p) => p.id);
    const counts = new Map<string, { yes: number; maybe: number }>();
    const mine = new Map<string, string>();
    if (ids.length) {
      const { data: rsvps } = await sb.from("sc_christmas_rsvps").select("plan_id, user_id, answer").in("plan_id", ids);
      for (const r of (rsvps ?? []) as { plan_id: string; user_id: string; answer: string }[]) {
        const c = counts.get(r.plan_id) ?? { yes: 0, maybe: 0 };
        if (r.answer === "yes") c.yes += 1;
        if (r.answer === "maybe") c.maybe += 1;
        counts.set(r.plan_id, c);
        if (r.user_id === me) mine.set(r.plan_id, r.answer);
      }
    }
    res.set("Cache-Control", "no-store");
    // 投稿した人の名前は出さない。自分の投稿かどうかだけ分かる
    res.json({
      active: christmasActive(),
      plans: list.map((p) => ({
        id: p.id,
        body: p.body,
        whenText: p.when_text,
        place: p.place,
        createdAt: p.created_at,
        mine: p.user_id === me,
        counts: counts.get(p.id) ?? { yes: 0, maybe: 0 },
        myAnswer: mine.get(p.id) ?? null
      }))
    });
  } catch (error) {
    next(error);
  }
});

const planSchema = z.object({
  body: z.string().trim().min(1, "予定の内容を書いてください。").max(120, "予定の内容は120文字までです。"),
  whenText: z.string().trim().min(1, "日時を書いてください。").max(40, "日時は40文字までです。"),
  place: z.string().trim().max(40, "場所は40文字までです。").default("")
});

christmas.post("/christmas/plans", async (req, res, next) => {
  try {
    requireActive();
    const me = currentUserId(res);
    const parsed = planSchema.safeParse(req.body);
    if (!parsed.success) throw new EventError(400, parsed.error.issues[0]?.message ?? "内容が正しくありません。");
    if (!allow(`plan:${me}`, 5, 10 * 60_000)) throw new EventError(429, "少し待ってから、もう一度お試しください。");
    const { data, error } = await sb
      .from("sc_christmas_plans")
      .insert({ user_id: me, body: parsed.data.body, when_text: parsed.data.whenText, place: parsed.data.place })
      .select("id")
      .single();
    if (error) throw error;
    res.status(201).json({ id: (data as { id: string }).id });
  } catch (error) {
    next(error);
  }
});

const rsvpSchema = z.object({ answer: z.enum(["yes", "maybe", "no"]) });

// 「行けます」「まだ分からない」「むずかしい」。回答は本人にしか分からない
christmas.post("/christmas/plans/:id/rsvp", async (req, res, next) => {
  try {
    requireActive();
    const me = currentUserId(res);
    const planId = String(req.params.id);
    if (!UUID.test(planId)) throw new EventError(404, "予定が見つかりません。");
    const parsed = rsvpSchema.safeParse(req.body);
    if (!parsed.success) throw new EventError(400, "回答を選んでください。");
    const { data: plan } = await sb.from("sc_christmas_plans").select("id, user_id").eq("id", planId).eq("deleted", false).maybeSingle();
    if (!plan) throw new EventError(404, "予定が見つかりません。");
    if ((plan as { user_id: string }).user_id === me) throw new EventError(400, "自分の予定には回答できません。");
    const { error } = await sb
      .from("sc_christmas_rsvps")
      .upsert({ plan_id: planId, user_id: me, answer: parsed.data.answer }, { onConflict: "plan_id,user_id" });
    if (error) throw error;
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// 投稿した本人だけが、予定を取り下げられる
christmas.delete("/christmas/plans/:id", async (req, res, next) => {
  try {
    const me = currentUserId(res);
    const planId = String(req.params.id);
    if (!UUID.test(planId)) throw new EventError(404, "予定が見つかりません。");
    const { error } = await sb.from("sc_christmas_plans").update({ deleted: true }).eq("id", planId).eq("user_id", me);
    if (error) throw error;
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

christmas.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (error instanceof EventError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  next(error);
});
