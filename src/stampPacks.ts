// スタンプマーケットのパック（端末に保存する分）
//
// ・画像は暗号文のまま IndexedDB（packs）に保存し、表示するたびに復号する。
//   端末の外には、復号の鍵を渡すときと、暗号文を取るとき以外は出ない。
// ・一度保存したパックは、サーバーに問い合わせずに使える（画像も一覧も端末から出す）。
// ・購入した人は purchased を立てる。スタンプの一覧に出すのは「購入済み かつ 保存済み」だけ。
// ・送られてきたパックは、一度だけ鍵と暗号文をもらって保存する。購入していなければ、一覧には出ない。
import { api } from "./api";
import { idbGet, idbKeys, idbPutOrThrow } from "./idb";

export type StoredItem = { id: string; name: string; mime: string; iv: ArrayBuffer; data: ArrayBuffer };
export type StoredPack = {
  id: string;
  name: string;
  version: number;
  // 復号の鍵（base64）。保存していないときは null
  keyB64: string | null;
  // 画像（暗号文）。保存していないときは null（購入しただけの状態）
  items: StoredItem[] | null;
  purchased: boolean;
};

const KEY_CACHE = new Map<string, CryptoKey>();
const URL_CACHE = new Map<string, string>();
const INFLIGHT = new Map<string, Promise<StoredPack>>();

export const bytesToB64 = (bytes: Uint8Array): string => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

export const b64ToBytes = (text: string): Uint8Array => {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
};

const readPack = (id: string) => idbGet<StoredPack>("packs", id);

async function writePack(pack: StoredPack) {
  await idbPutOrThrow("packs", pack.id, pack);
}

// 購入の記録（購入は仙人アカウントのポイントを使ってサーバーで行う。ここでは端末に印をつける）
export async function markPurchased(id: string, name: string) {
  const current = await readPack(id);
  await writePack({ id, name, version: current?.version ?? 0, keyB64: current?.keyB64 ?? null, items: current?.items ?? null, purchased: true });
}

function keyOf(packId: string, keyB64: string): Promise<CryptoKey> {
  const cached = KEY_CACHE.get(packId);
  if (cached) return Promise.resolve(cached);
  return crypto.subtle.importKey("raw", b64ToBytes(keyB64) as BufferSource, "AES-GCM", false, ["decrypt"]).then((key) => {
    KEY_CACHE.set(packId, key);
    return key;
  });
}

// 暗号文の画像を、CDN から取って並べる（鍵は含まない。CDN には暗号化された画像だけがある）
async function fetchItems(id: string, version: number, cdnUrl: string): Promise<StoredItem[]> {
  const res = await fetch(`${cdnUrl}/v1/packs/${id}/v/${version}/bundle`, { credentials: "omit" });
  if (!res.ok) throw new Error("スタンプの画像を取得できませんでした。");
  const bundle = (await res.json()) as { items: { id: string; name: string; mime: string; iv: string; data: string }[] };
  return bundle.items.map((item) => {
    const iv = b64ToBytes(item.iv);
    const data = b64ToBytes(item.data);
    return { id: item.id, name: item.name, mime: item.mime, iv: iv.buffer as ArrayBuffer, data: data.buffer as ArrayBuffer };
  });
}

// 購入前に、暗号文の画像だけを端末に保存しておく（鍵はもらわない。使うには購入して鍵をもらう）
// 同じ版をもう持っていれば、何もしない（サーバーにも行かない）
export async function prefetchPack(id: string, name: string, version: number, cdnUrl: string): Promise<void> {
  const current = await readPack(id);
  if (current?.items && current.version === version) return;
  const items = await fetchItems(id, version, cdnUrl);
  await writePack({
    id,
    name,
    version,
    keyB64: current?.version === version ? current.keyB64 : null,
    items,
    purchased: current?.purchased ?? false
  });
}

// サーバーから鍵をもらい、画像は端末にあればそれを使う（なければ取りに行く）。端末に保存する
export function downloadPack(id: string): Promise<StoredPack> {
  const running = INFLIGHT.get(id);
  if (running) return running;
  const task = (async () => {
    // 鍵：購入した人、または送られた人だけ。サーバーが確かめる（これが購入後にサーバーへ行く唯一の場面）
    const grant = await api<{ id: string; name: string; version: number; key: string; cdnUrl: string }>(`/api/stamp-market/packs/${id}/key`);
    const current = await readPack(id);
    const items = current?.items && current.version === grant.version ? current.items : await fetchItems(id, grant.version, grant.cdnUrl);
    // 鍵が合っているかを、1枚目で確かめてから保存する
    const first = items[0];
    if (!first) throw new Error("スタンプが空でした。");
    await decryptItem(id, grant.key, first);

    const pack: StoredPack = {
      id,
      name: grant.name,
      version: grant.version,
      keyB64: grant.key,
      items,
      purchased: current?.purchased ?? false
    };
    await writePack(pack);
    return pack;
  })().finally(() => INFLIGHT.delete(id));
  INFLIGHT.set(id, task);
  return task;
}

async function decryptItem(packId: string, keyB64: string, item: StoredItem): Promise<ArrayBuffer> {
  const key = await keyOf(packId, keyB64);
  return crypto.subtle.decrypt(
    { name: "AES-GCM", iv: item.iv, additionalData: new TextEncoder().encode(`${packId}/${item.id}`) },
    key,
    item.data
  );
}

// 端末に保存済みのパック（なければ取りに行く）
export async function ensurePack(id: string): Promise<StoredPack> {
  const stored = await readPack(id);
  if (stored?.items && stored.keyB64) return stored;
  return downloadPack(id);
}

// スタンプの画像のURL。保存済みなら端末から、なければ一度だけ取りに行く
export async function packItemUrl(packId: string, itemId: string): Promise<string> {
  const cacheKey = `${packId}/${itemId}`;
  const cached = URL_CACHE.get(cacheKey);
  if (cached) return cached;
  const pack = await ensurePack(packId);
  const item = pack.items?.find((i) => i.id === itemId);
  if (!item || !pack.keyB64) throw new Error("スタンプが見つかりません。");
  const plain = await decryptItem(packId, pack.keyB64, item);
  const url = URL.createObjectURL(new Blob([plain], { type: item.mime }));
  URL_CACHE.set(cacheKey, url);
  return url;
}

// 保存してあるパックすべて（購入の有無を問わない）
export const allStoredPacks = () => loadAll();

// 一覧に出してよいパック（購入済み かつ 保存済み）
export async function usablePacks(): Promise<StoredPack[]> {
  const packs = await loadAll();
  return packs.filter((p) => p.purchased && p.items && p.keyB64);
}

// 購入したが、まだ保存していないパック（「ダウンロードしてください」と出す）
export async function pendingPacks(): Promise<StoredPack[]> {
  const packs = await loadAll();
  return packs.filter((p) => p.purchased && !(p.items && p.keyB64));
}

async function loadAll(): Promise<StoredPack[]> {
  const ids = await idbKeys("packs");
  const packs = await Promise.all(ids.map((id) => readPack(id)));
  return packs.filter((p): p is StoredPack => Boolean(p)).sort((a, b) => a.name.localeCompare(b.name, "ja"));
}

// 購入済みの一覧（サーバーの答え）を、端末の印に合わせる
export async function syncOwned(owned: { id: string; name: string }[]) {
  for (const pack of owned) {
    const current = await readPack(pack.id);
    if (!current?.purchased) await markPurchased(pack.id, pack.name);
  }
}

// 同じ画像を何度も復号しないよう、URL の寿命は画面の寿命と同じにする（ページを閉じれば消える）
export function revokePackUrls() {
  for (const url of URL_CACHE.values()) URL.revokeObjectURL(url);
  URL_CACHE.clear();
}
