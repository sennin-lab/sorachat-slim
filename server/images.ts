import { decryptText } from "./crypto.js";
import { broadcastToConversation } from "./messages.js";
import { IMAGE_RETENTION_MS, deleteBlobOrThrow } from "./media.js";
import { sb } from "./supabase.js";
import { messageImagePaths, purgeCdnPaths } from "./cdn.js";

// 送った日から3日たった画像を、保存先（Turso）と、メッセージの行から完全に消す。
// Turso の削除に失敗した行は残し、次の回にやり直す（消し忘れを作らないため）
const SWEEP_EVERY_MS = 30 * 60 * 1000;
let running = false;

export async function sweepExpiredImages(): Promise<number> {
  if (running) return 0;
  running = true;
  let removed = 0;
  try {
    const cutoff = new Date(Date.now() - IMAGE_RETENTION_MS).toISOString();
    for (let round = 0; round < 50; round++) {
      const { data, error } = await sb
        .from("sc_messages")
        .select("id, conversation_id, body")
        .eq("kind", "image")
        .lt("created_at", cutoff)
        .limit(100);
      if (error) throw error;
      const rows = (data ?? []) as { id: string; conversation_id: string; body: string | null }[];
      if (!rows.length) break;
      for (const row of rows) {
        const path = decryptText(row.body);
        if (path) {
          try {
            await deleteBlobOrThrow(path);
          } catch (err) {
            console.error("期限切れの画像を Turso から消せませんでした（次の回にやり直します）", err);
            continue;
          }
        }
        await sb.from("sc_reactions").delete().eq("message_id", row.id);
        const { error: deleteError } = await sb.from("sc_messages").delete().eq("id", row.id);
        if (deleteError) {
          console.error("期限切れの画像のメッセージを消せませんでした", deleteError);
          continue;
        }
        removed++;
        await purgeCdnPaths(messageImagePaths(row.id));
        await broadcastToConversation(row.conversation_id, { type: "message_deleted", conversationId: row.conversation_id, id: row.id });
      }
    }
  } catch (err) {
    console.error("期限切れの画像の削除に失敗しました", err);
  } finally {
    running = false;
  }
  return removed;
}

// サーバーの起動時に1回、そのあとは30分ごとに実行する
export function startImageSweeper() {
  void sweepExpiredImages();
  const timer = setInterval(() => void sweepExpiredImages(), SWEEP_EVERY_MS);
  timer.unref();
}
