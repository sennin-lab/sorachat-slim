// スタンプマーケットの一覧・商品の詳細・作者・評価・見本の画像を、端末（IndexedDB）に覚えておく。
//
// ・開くたびにサーバーへ行かない。端末に覚えたものを先に出す。
// ・覚えたものが6時間より古いときだけ、表示したあとで裏で取り直す（次に開いたとき新しくなる）。
// ・購入・評価・出品のあとは forgetCatalog() で消し、次に開いたとき新しく取る。
// ・見本の画像は、版（version）ごとに1回だけ CDN から取って端末に保存する。
import { api } from "./api";
import { idbDelete, idbGet, idbKeys, idbPut } from "./idb";

const TTL_MS = 6 * 60 * 60 * 1000;
const PREFIX = "stamp-catalog:";
const PREVIEW_PREFIX = "stamp-preview:";

type Entry<T> = { at: number; data: T };

const inflight = new Map<string, Promise<unknown>>();

function refresh<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const task = fetcher()
    .then(async (data) => {
      await idbPut("kv", key, { at: Date.now(), data } satisfies Entry<T>);
      return data;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, task);
  return task;
}

// 端末にあれば、それを返す。古ければ返したあとで取り直す。なければ取りに行く
async function cached<T>(name: string, fetcher: () => Promise<T>): Promise<T> {
  const key = `${PREFIX}${name}`;
  const stored = await idbGet<Entry<T>>("kv", key);
  if (stored) {
    if (Date.now() - stored.at > TTL_MS) refresh(key, fetcher).catch(() => undefined);
    return stored.data;
  }
  return refresh(key, fetcher);
}

export const getList = <T>() => cached<T>("list", () => api<T>("/api/stamp-market/packs"));
export const getPack = <T>(id: string) => cached<T>(`pack:${id}`, () => api<T>(`/api/stamp-market/packs/${id}`));
export const getAuthor = <T>(id: string) => cached<T>(`author:${id}`, () => api<T>(`/api/stamp-market/authors/${id}`));
export const getReviews = <T>(id: string) => cached<T>(`reviews:${id}`, () => api<T>(`/api/stamp-market/packs/${id}/reviews`));

// 購入・評価・出品のあとに使う。次に開いたとき、サーバーから新しく取り直す
export async function forgetCatalog(): Promise<void> {
  const keys = await idbKeys("kv");
  await Promise.all(keys.filter((k) => k.startsWith(PREFIX)).map((k) => idbDelete("kv", k)));
}

// 見本の画像（暗号化しない・公開）。版ごとに1回だけ取り、以後は端末から出す
const previewUrls = new Map<string, string>();

export async function previewUrl(packId: string, version: number, itemId: string, cdnUrl: string): Promise<string> {
  const key = `${packId}/${version}/${itemId}`;
  const shown = previewUrls.get(key);
  if (shown) return shown;
  const storedKey = `${PREVIEW_PREFIX}${key}`;
  let blob = await idbGet<Blob>("kv", storedKey);
  if (!blob) {
    // CDN が設定されていればそこから。なければ、このサーバーが中継する（CDN の設定に頼らず見本を出す）
    const direct = cdnUrl
      ? `${cdnUrl}/v1/packs/${packId}/v/${version}/preview/${itemId}`
      : `/api/stamp-market/preview/${packId}/${version}/${itemId}`;
    const res = await fetch(direct, { credentials: cdnUrl ? "omit" : "same-origin" });
    if (res.status === 404) throw new Error("この画像には見本がありません。");
    if (!res.ok) throw new Error("見本を取得できませんでした。");
    blob = await res.blob();
    await idbPut("kv", storedKey, blob);
  }
  const url = URL.createObjectURL(blob);
  previewUrls.set(key, url);
  return url;
}
