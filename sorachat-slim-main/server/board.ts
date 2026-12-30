import { Router, type NextFunction, type Request, type Response } from "express";
import { currentUserId, requireAuth } from "./auth.js";
import { avatarVersionOf } from "./avatarVersion.js";
import { UUID } from "./messages.js";
import { isAllowedImage, readImage, removeImage, saveImage, upload } from "./media.js";
import { sb } from "./supabase.js";

// 掲示板：投稿（テキスト・画像）、返信（何段でも）、いいね。ログインした人なら誰でも見られる
export const board = Router();
board.use("/board", requireAuth);

const PAGE_SIZE = 20;
const THREAD_LIMIT = 500;
const BODY_MAX = 1000;
// IN で一度に調べる投稿の数（URL が長くなりすぎないように小分けにする）
const IN_CHUNK = 50;

type BoardRow = {
  id: string;
  user_id: string;
  parent_id: string | null;
  root_id: string | null;
  body: string;
  image_path: string | null;
  created_at: string;
};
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

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function authorsOf(ids: string[]): Promise<Map<string, UserRow>> {
  const map = new Map<string, UserRow>();
  if (!ids.length) return map;
  const { data, error } = await sb.from("sc_users").select("id, display_name, username, avatar_path").in("id", ids);
  if (error) throw error;
  for (const u of (data ?? []) as UserRow[]) map.set(u.id, u);
  return map;
}

// いいねの数と、自分がいいねしたかどうか
async function likesOf(ids: string[], me: string) {
  const count = new Map<string, number>();
  const mine = new Set<string>();
  for (const part of chunks(ids, IN_CHUNK)) {
    const { data, error } = await sb.from("sc_board_likes").select("post_id, user_id").in("post_id", part);
    if (error) throw error;
    for (const like of (data ?? []) as { post_id: string; user_id: string }[]) {
      count.set(like.post_id, (count.get(like.post_id) ?? 0) + 1);
      if (like.user_id === me) mine.add(like.post_id);
    }
  }
  return { count, mine };
}

// 投稿一覧用：直下の返信の数を、DB に問い合わせて数える
async function replyCountsOf(ids: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (const part of chunks(ids, IN_CHUNK)) {
    const { data, error } = await sb.from("sc_board_posts").select("parent_id").in("parent_id", part);
    if (error) throw error;
    for (const r of (data ?? []) as { parent_id: string }[]) counts.set(r.parent_id, (counts.get(r.parent_id) ?? 0) + 1);
  }
  return counts;
}

// 手元にある行の中で、直下の返信の数を数える
function countChildren(rows: BoardRow[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const r of rows) if (r.parent_id) counts.set(r.parent_id, (counts.get(r.parent_id) ?? 0) + 1);
  return counts;
}

// ある投稿とその下にぶら下がる投稿すべて（返信の返信も含む）の id の集合
function subtreeOf(rootId: string, rows: BoardRow[]): Set<string> {
  const kids = new Map<string, string[]>();
  for (const r of rows) {
    if (r.parent_id) kids.set(r.parent_id, [...(kids.get(r.parent_id) ?? []), r.id]);
  }
  const out = new Set<string>();
  const stack = [rootId];
  while (stack.length) {
    const cur = stack.pop()!;
    if (out.has(cur)) continue;
    out.add(cur);
    stack.push(...(kids.get(cur) ?? []));
  }
  return out;
}

// 投稿が属するスレッド全体の行（先頭に指定した投稿、そのあとは古い順）
async function threadRowsOf(post: BoardRow): Promise<BoardRow[]> {
  const threadKey = post.root_id ?? post.id;
  const { data, error } = await sb
    .from("sc_board_posts")
    .select("*")
    .eq("root_id", threadKey)
    .order("created_at", { ascending: true })
    .limit(THREAD_LIMIT);
  if (error) throw error;
  const pool = new Map<string, BoardRow>([[post.id, post]]);
  for (const row of (data ?? []) as BoardRow[]) pool.set(row.id, row);
  return [...pool.values()];
}

// 画面に返す形（画像の保存先や、他人の詳しい情報は含めない）
async function viewsOf(rows: BoardRow[], me: string, replyCounts: Map<string, number>) {
  const authors = await authorsOf([...new Set(rows.map((r) => r.user_id))]);
  const likes = await likesOf(
    rows.map((r) => r.id),
    me
  );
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
      replyCount: replyCounts.get(r.id) ?? 0,
      likeCount: likes.count.get(r.id) ?? 0,
      liked: likes.mine.has(r.id)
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
  let query = sb
    .from("sc_board_posts")
    .select("*")
    .is("parent_id", null)
    .order("created_at", { ascending: false })
    .limit(PAGE_SIZE + 1);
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
  const page = rows.slice(0, PAGE_SIZE);
  const posts = await viewsOf(page, me, await replyCountsOf(page.map((r) => r.id)));
  res.set("Cache-Control", "no-store");
  res.json({ posts, hasMore });
});

// 投稿1件の詳細：その投稿と、その下にぶら下がる返信すべて（返信の返信も含む・古い順）
board.get("/board/posts/:id", async (req, res) => {
  const id = String(req.params.id);
  const me = currentUserId(res);
  const post = await postRow(id);
  if (!post) {
    res.status(404).json({ error: "投稿が見つかりません。" });
    return;
  }
  const rows = await threadRowsOf(post);
  const inTree = subtreeOf(post.id, rows);
  const nodes = rows.filter((r) => inTree.has(r.id));
  const [detail, ...replies] = await viewsOf(nodes, me, countChildren(rows));
  res.set("Cache-Control", "no-store");
  res.json({ post: detail, replies });
});

// 投稿（テキスト・画像）または返信。parentId があれば、その投稿（返信にも返信できる）への返信になる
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
  let rootId: string | null = null;
  if (parentId) {
    const parent = UUID.test(parentId) ? await postRow(parentId) : null;
    if (!parent) {
      res.status(400).json({ error: "返信先の投稿が見つかりません。" });
      return;
    }
    // 返信は、そのスレッドの一番上の投稿に属する
    rootId = parent.root_id ?? parent.id;
  }

  const path = file ? await saveImage(file, "board") : null;
  const { data, error } = await sb
    .from("sc_board_posts")
    .insert({ user_id: me, parent_id: parentId, root_id: rootId, body, image_path: path })
    .select("*")
    .single();
  if (error) {
    // 投稿が保存できなかったら、画像も残さない
    await removeImage(path);
    throw error;
  }
  const [view] = await viewsOf([data as BoardRow], me, new Map());
  res.status(201).json(view);
});

// いいねの切り替え（押していなければ付ける、押していれば取り消す）
board.post("/board/posts/:id/like", async (req, res) => {
  const id = String(req.params.id);
  const me = currentUserId(res);
  const row = await postRow(id);
  if (!row) {
    res.status(404).json({ error: "投稿が見つかりません。" });
    return;
  }
  const { data: found, error: findError } = await sb
    .from("sc_board_likes")
    .select("post_id")
    .eq("post_id", id)
    .eq("user_id", me)
    .maybeSingle();
  if (findError) throw findError;
  if (found) {
    const { error } = await sb.from("sc_board_likes").delete().eq("post_id", id).eq("user_id", me);
    if (error) throw error;
  } else {
    const { error } = await sb
      .from("sc_board_likes")
      .upsert({ post_id: id, user_id: me }, { onConflict: "post_id,user_id", ignoreDuplicates: true });
    if (error) throw error;
  }
  const { count, error: countError } = await sb
    .from("sc_board_likes")
    .select("post_id", { count: "exact", head: true })
    .eq("post_id", id);
  if (countError) throw countError;
  res.set("Cache-Control", "no-store");
  res.json({ liked: !found, likeCount: count ?? 0 });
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

// 投稿の削除（自分の投稿だけ）。下にぶら下がる返信もまとめて消え、その画像も消す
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
  const rows = await threadRowsOf(row);
  const doomed = subtreeOf(row.id, rows);
  for (const r of rows) {
    if (doomed.has(r.id) && r.image_path) await removeImage(r.image_path);
  }
  const { error } = await sb.from("sc_board_posts").delete().eq("id", id);
  if (error) throw error;
  res.json({ ok: true });
});
