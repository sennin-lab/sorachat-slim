// 見本の自動作成。購入前の人にも中身が見えるように、暗号化された画像をサーバーの中で復号して小さく縮める。
//
// ・復号は、Workers に保存されている鍵（パックごとの鍵）で行う。鍵はサーバーの外には出さない。
// ・縮めた画像（WebP・80KB 以下）は「見本」として公開する。見本は暗号化しない（購入前の人にも見せる前提）。
// ・1つのパックは1回の処理にまとめる（同時に開かれても、重複して復号しない）。
// ・1枚だけ壊れていても、ほかの枚の見本は作る。
import sharp from "sharp";
import { stampMarketConfig as market } from "./config.js";
import { withKeyedLock } from "./keyedLock.js";

const PREVIEW_MAX_BYTES = 80 * 1024;
const DONE_TTL_MS = 10 * 60_000;
const doneAt = new Map<string, number>();

type KeyBody = { id: string; name: string; version: number; key: string };
type BundleBody = { id: string; version: number; items: { id: string; name: string; mime: string; iv: string; data: string }[] };

function callWorker(path: string, init: RequestInit = {}): Promise<Response> {
  if (!market.workerUrl || !market.internalToken) throw new Error("スタンプマーケットの保存先が設定されていません");
  return fetch(`${market.workerUrl}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${market.internalToken}`, "content-type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(60_000)
  });
}

// 大きさと画質を下げながら、80KB 以下になるまで縮める
async function smallWebp(plain: Uint8Array): Promise<Buffer> {
  for (const side of [160, 128, 96]) {
    for (const quality of [80, 65, 50]) {
      const out = await sharp(plain).rotate().resize(side, side, { fit: "inside", withoutEnlargement: true }).webp({ quality }).toBuffer();
      if (out.length <= PREVIEW_MAX_BYTES) return out;
    }
  }
  throw new Error("見本が大きすぎます");
}

// パックの見本を作って、保存する。すでに作ったばかりなら何もしない
export function ensurePreviews(packId: string): Promise<boolean> {
  return withKeyedLock(`preview:${packId}`, async () => {
    const done = doneAt.get(packId);
    if (done && Date.now() - done < DONE_TTL_MS) return true;

    const keyRes = await callWorker(`/v1/internal/packs/${packId}/key`);
    if (!keyRes.ok) return false;
    const keyBody = (await keyRes.json()) as KeyBody;

    const bundleRes = await callWorker(`/v1/packs/${packId}/v/${keyBody.version}/bundle`);
    if (!bundleRes.ok) return false;
    const bundle = (await bundleRes.json()) as BundleBody;

    const key = await crypto.subtle.importKey("raw", new Uint8Array(Buffer.from(keyBody.key, "base64")), "AES-GCM", false, ["decrypt"]);
    const enc = new TextEncoder();
    const items: { id: string; preview: string }[] = [];
    for (const item of bundle.items) {
      try {
        const plain = new Uint8Array(
          await crypto.subtle.decrypt(
            { name: "AES-GCM", iv: new Uint8Array(Buffer.from(item.iv, "base64")), additionalData: enc.encode(`${packId}/${item.id}`) },
            key,
            new Uint8Array(Buffer.from(item.data, "base64"))
          )
        );
        items.push({ id: item.id, preview: (await smallWebp(plain)).toString("base64") });
      } catch (error) {
        console.error(`[stamp-preview] ${packId}/${item.id} の見本を作れませんでした`, error);
      }
    }
    if (items.length === 0) return false;

    const saved = await callWorker(`/v1/internal/packs/${packId}/previews`, { method: "PUT", body: JSON.stringify({ items }) });
    if (!saved.ok) return false;
    doneAt.set(packId, Date.now());
    return true;
  });
}
