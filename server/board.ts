import { Router, type NextFunction, type Request, type Response } from "express";
import { currentUserId, requireAuth } from "./auth.js";
import { avatarVersionOf } from "./avatarVersion.js";
import { UUID } from "./messages.js";
import { isAllowedImage, readImage, removeImage, saveImage, upload } from "./media.js";
import { sb } from "./supabase.js";

// 掲示板：投稿（テキスト・画像）と、投稿への返信。ログインした人なら誰でも見られる
export const board = Router();
board.use("/board", requireAuth);

const PAGE_SIZE = 20;
const REPLY_LIMIT = 200;
const BODY_MAX = 1000;

type BoardRow = { id: string; user_id: string; parent_id: string | null; body: string; image_path: string | null; created_at: string };
type UserRow = { id: string; display_name: string; username: string; avatar_path: string | null };

// 画像の受け取り（大きすぎるときは理由を日本語で返す）
const imageUpload = (req: Request, res: Response, next: NextFunction) =>
  upload.single("file")(req, res, (err?: unknown) => {
    if (err) {
      res.status(413).json({ error: "画像は10MBまでです。" });
      return;
    }
    next();
  });

// 空の文字や null は「なし」として扱う（フォームから空で届くことがあるため）
const blankToNull = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);

async function authorsOf(ids: string[]): Promise<Map<string, UserRow>> {
  const map = new Map<string, UserRow>();
  if (!ids.length) return map;
  const { data, error } = await sb.from("sc_users").select("id, display_name, username, avatar_path").in("id", ids);
  if (error) throw error;
  for (const u of (data ?? []) as UserRow[]) map.set(u.id, u);
  return map;
}

// 画面に返す形（画像の保存先や、他人の詳しい情報は含めない）
async function viewsOf(rows: BoardRow[], me: string, withReplyCount: boolean) {
  const authors = await authorsOf([...new Set(rows.map((r) => r.user_id))]);
  const replyCounts = new Map<string, number>();
  if (withReplyCount && rows.length) {
    const { data, error } = await sb.from("sc_board_posts").select("parent_id").in("parent_id", rows.map((r) => r.id));
    if (error) throw error;
    for (const r of (data ?? []) as { parent_id: string }[]) replyCounts.set(r.parent_id, (replyCounts.get(r.parent_id) ?? 0) + 1);
  }
  return rows.map((r) => {
    const u = authors.get(r.user_id);
    return {
      id: r.id,
      parentId: r.parent_id,
      body: r.body,
      imageUrl: r.image_path ? `/api/board/posts/${r.id}/image` : null,
      createdAt: r.created_at,
      mine: r.user_id === me,
      author: {
        id: r.user_id,
        displayName: u?.display_name ?? "退会したユーザー",
        username: u?.username ?? "",
        hasAvatar: Boolean(u?.avatar_path),
        avatarVersion: avatarVersionOf(u?.avatar_path)
      },
      replyCount: replyCounts.get(r.id) ?? 0
    };
  });
}

// 投稿か返信を1件取る（なければ null）
async function postRow(id: string): Promise<BoardRow | null> {
  if (!UUID.test(id)) return null;
  const { data, error } = await sb.from("sc_board_posts").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  return (data as BoardRow | null) ?? null;
}

// 投稿の一覧（新しい順・ページごとに返す。before に次のページの境目を渡す）
board.get("/board/posts", async (req, res) => {
  const me = currentUserId(res);
  let query = sb.from("sc_board_posts").select("*").is("parent_id", null).order("created_at", { ascending: false }).limit(PAGE_SIZE + 1);
  const before = typeof req.query.before === "string" ? req.query.before : "";
  if (before) {
    if (Number.isNaN(Date.parse(before))) {
      res.status(400).json({ error: "表示の位置が正しくありません。" });
      return;
    }
    query = query.lt("created_at", before);
  }
  const { data, error } = await query;
  if (error) throw error;
  const rows = (data ?? []) as BoardRow[];
  const hasMore = rows.length > PAGE_SIZE;
  const posts = await viewsOf(rows.slice(0, PAGE_SIZE), me, true);
  res.set("Cache-Control", "no-store");
  res.json({ posts, hasMore });
});

// ある投稿への返信（古い順）
board.get("/board/posts/:id/replies", async (req, res) => {
  const id = String(req.params.id);
  const me = currentUserId(res);
  const parent = await postRow(id);
  if (!parent || parent.parent_id) {
    res.status(404).json({ error: "投稿が見つかりません。" });
    return;
  }
  const { data, error } = await sb
    .from("sc_board_posts")
    .select("*")
    .eq("parent_id", id)
    .order("created_at", { ascending: true })
    .limit(REPLY_LIMIT);
  if (error) throw error;
  res.set("Cache-Control", "no-store");
  res.json({ replies: await viewsOf((data ?? []) as BoardRow[], me, false) });
});

// 投稿（テキスト・画像）または返信。parentId があれば、その投稿への返信になる
board.post("/board/posts", imageUpload, async (req, res) => {
  const me = currentUserId(res);
  const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
  if (body.length > BODY_MAX) {
    res.status(400).json({ error: `本文は${BODY_MAX}文字までです。` });
    return;
  }
  const file = req.file;
  if (!body && !file) {
    res.status(400).json({ error: "文字か画像を入れてください。" });
    return;
  }
  if (file && !isAllowedImage(file)) {
    res.status(415).json({ error: "JPEG・PNG・WebP・GIF の画像を選んでください。" });
    return;
  }
  const parentId = blankToNull(req.body?.parentId);
  if (parentId) {
    const parent = UUID.test(parentId) ? await postRow(parentId) : null;
    if (!parent || parent.parent_id) {
      res.status(400).json({ error: "返信先の投稿が見つかりません。" });
      return;
    }
  }

  const path = file ? await saveImage(file, "board") : null;
  const { data, error } = await sb
    .from("sc_board_posts")
    .insert({ user_id: me, parent_id: parentId, body, image_path: path })
    .select("*")
    .single();
  if (error) {
    // 投稿が保存できなかったら、画像も残さない
    await removeImage(path);
    throw error;
  }
  const [view] = await viewsOf([data as BoardRow], me, false);
  res.status(201).json(view);
});

// 画像の中身（ログインした人なら見られる）
board.get("/board/posts/:id/image", async (req, res) => {
  const id = String(req.params.id);
  const row = await postRow(id);
  const path = row?.image_path ?? null;
  const image = path ? await readImage(path) : null;
  if (!image) {
    res.status(404).end();
    return;
  }
  res.setHeader("Content-Type", image.type);
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.send(image.buffer);
});

// 投稿の削除（自分の投稿だけ。返信もまとめて消え、画像も消す）
board.delete("/board/posts/:id", async (req, res) => {
  const id = String(req.params.id);
  const me = currentUserId(res);
  const row = await postRow(id);
  if (!row) {
    res.status(404).json({ error: "投稿が見つかりません。" });
    return;
  }
  if (row.user_id !== me) {
    res.status(403).json({ error: "自分の投稿だけ削除できます。" });
    return;
  }
  // 返信の画像も含めて、保存先（Turso）から消す
  const { data: children, error: childError } = await sb
    .from("sc_board_posts")
    .select("id, image_path")
    .eq("parent_id", id);
  if (childError) throw childError;
  const paths = [row.image_path, ...((children ?? []) as { image_path: string | null }[]).map((c) => c.image_path)].filter(
    (p): p is string => Boolean(p)
  );
  for (const path of paths) await removeImage(path);
  const { error } = await sb.from("sc_board_posts").delete().eq("id", id);
  if (error) throw error;
  res.json({ ok: true });
});
