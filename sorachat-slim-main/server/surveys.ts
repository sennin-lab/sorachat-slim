import { Router } from "express";
import { z } from "zod";
import { currentUserId, requireAuth } from "./auth.js";
import { UUID } from "./messages.js";
import { sb } from "./supabase.js";

// アンケート：管理者パネルで作り、配信すると、アプリを開いた人に必須の回答画面として出る
export const surveys = Router();
surveys.use("/surveys", requireAuth);

export type SurveyType = "single" | "multi" | "text";
export type SurveyQuestion = { id: string; text: string; type: SurveyType; options: string[]; required: boolean };
export type SurveyRow = { id: string; title: string; description: string; questions: SurveyQuestion[]; active?: boolean; published_at?: string | null; created_at?: string };

const questionInput = z
  .object({
    text: z.string().trim().min(1, "質問文を入れてください。").max(200),
    type: z.enum(["single", "multi", "text"]),
    options: z.array(z.string().trim().min(1).max(100)).max(10).default([]),
    required: z.boolean().default(true)
  })
  .superRefine((q, ctx) => {
    if (q.type !== "text" && q.options.length < 2) {
      ctx.addIssue({ code: "custom", message: "選択肢は2つ以上入れてください。", path: ["options"] });
    }
  });

export const surveyInputSchema = z.object({
  title: z.string().trim().min(1, "タイトルを入れてください。").max(60),
  description: z.string().trim().max(500).default(""),
  questions: z.array(questionInput).min(1, "質問を1つ以上入れてください。").max(20),
  publish: z.boolean().default(false)
});

// 保存する形（質問ごとに番号をつける。回答はこの番号で結びつく）
export function normalizeQuestions(input: z.infer<typeof questionInput>[]): SurveyQuestion[] {
  return input.map((q, i) => ({
    id: `q${i + 1}`,
    text: q.text,
    type: q.type,
    options: q.type === "text" ? [] : q.options,
    required: q.required
  }));
}

// 回答を確かめる。必須の質問が空だったり、選択肢の番号が正しくなかったりしたら理由を返す
export function checkAnswers(questions: SurveyQuestion[], answers: unknown): { ok: true; stored: Record<string, unknown> } | { ok: false; error: string } {
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return { ok: false, error: "回答の形が正しくありません。" };
  const given = answers as Record<string, unknown>;
  const stored: Record<string, unknown> = {};
  for (const q of questions) {
    const value = given[q.id];
    if (q.type === "text") {
      const text = typeof value === "string" ? value.trim() : "";
      if (text.length > 500) return { ok: false, error: "自由記述は500文字までです。" };
      if (!text && q.required) return { ok: false, error: `「${q.text}」に答えてください。` };
      stored[q.id] = text || null;
      continue;
    }
    const picks: unknown[] = q.type === "single" ? (value === undefined || value === null ? [] : [value]) : Array.isArray(value) ? value : [];
    const valid = picks.every((p) => typeof p === "number" && Number.isInteger(p) && p >= 0 && p < q.options.length);
    const unique = new Set(picks).size === picks.length;
    if (!valid || !unique || (q.type === "single" && picks.length > 1)) return { ok: false, error: `「${q.text}」の答えが正しくありません。` };
    if (!picks.length) {
      if (q.required) return { ok: false, error: `「${q.text}」に答えてください。` };
      stored[q.id] = null;
      continue;
    }
    stored[q.id] = q.type === "single" ? picks[0] : [...(picks as number[])].sort((a, b) => a - b);
  }
  return { ok: true, stored };
}

// 利用者に見せる形（回答者の名前などは含めない）
export function surveyView(row: SurveyRow) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    questions: row.questions.map(({ id, text, type, options, required }) => ({ id, text, type, options, required }))
  };
}

// 未回答で配信中のアンケートのうち、一番古いものを1つ返す（回答が終わるまで順に出る）
surveys.get("/surveys/pending", async (_req, res) => {
  const me = currentUserId(res);
  const { data, error } = await sb
    .from("sc_surveys")
    .select("id, title, description, questions")
    .eq("active", true)
    .order("published_at", { ascending: true })
    .limit(20);
  if (error) throw error;
  const { data: done, error: doneError } = await sb.from("sc_survey_answers").select("survey_id").eq("user_id", me);
  if (doneError) throw doneError;
  const answered = new Set((done ?? []).map((r: { survey_id: string }) => r.survey_id));
  const next = ((data ?? []) as SurveyRow[]).find((s) => !answered.has(s.id));
  res.json({ survey: next ? surveyView(next) : null });
});

surveys.post("/surveys/:id/answer", async (req, res) => {
  const id = String(req.params.id);
  const me = currentUserId(res);
  if (!UUID.test(id)) {
    res.status(404).json({ error: "アンケートが見つかりません。" });
    return;
  }
  const { data, error } = await sb.from("sc_surveys").select("id, questions, active").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data || !data.active) {
    res.status(404).json({ error: "このアンケートは配信が終わっています。" });
    return;
  }
  const checked = checkAnswers(data.questions as SurveyQuestion[], req.body?.answers);
  if (!checked.ok) {
    res.status(400).json({ error: checked.error });
    return;
  }
  const { error: insertError } = await sb.from("sc_survey_answers").insert({ survey_id: id, user_id: me, answers: checked.stored });
  // すでに回答済み（二重送信）のときは、そのまま成功として扱う
  if (insertError && (insertError as { code?: string }).code !== "23505") throw insertError;
  res.status(201).json({ ok: true });
});
