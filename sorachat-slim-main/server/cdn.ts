// Cloudflare（無料プラン）のキャッシュを、必要なときに消す。
// 公開キャッシュできる画像（チャット画像・アイコン）は、取り消し・期限切れ・削除のときに CDN からも消す。
// 設定（CLOUDFLARE_ZONE_ID と CLOUDFLARE_API_TOKEN）が空なら何もしない。失敗してもアプリは止めない（ログだけ残す）。
import { config } from "./config.js";

const PURGE_BATCH = 30; // 無料プランの「URL指定の削除」は一度に30件まで

// チャット画像の URL（通常の表示と「ダウンロード」の両方）
export function messageImagePaths(messageId: string): string[] {
  return [`/api/dm/messages/${messageId}/image`, `/api/dm/messages/${messageId}/image?download=1`];
}

export async function purgeCdnPaths(paths: string[]): Promise<void> {
  const zone = config.cloudflareZoneId;
  const token = config.cloudflareApiToken;
  if (!zone || !token || !config.appOrigin || paths.length === 0) return;
  const files = [...new Set(paths)].map((p) => `${config.appOrigin}${p}`);
  for (let i = 0; i < files.length; i += PURGE_BATCH) {
    try {
      const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${zone}/purge_cache`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ files: files.slice(i, i + PURGE_BATCH) })
      });
      if (!res.ok) console.error(`[cdn] Cloudflare のキャッシュを消せませんでした（${res.status}）`, await res.text().catch(() => ""));
    } catch (error) {
      console.error("[cdn] Cloudflare への接続に失敗しました", error);
    }
  }
}
