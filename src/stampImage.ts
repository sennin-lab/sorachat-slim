import { bytesToB64 } from "./stampPacks";

// スタンプにする画像を、端末の中で縮める（長い辺 512px・1枚 300KB まで）。
// WebP にできる端末では WebP、できなければ PNG になる。動くGIFは1コマ目だけになる。
export const STAMP_MAX_BYTES = 300 * 1024;
const ALLOWED = new Set(["image/webp", "image/png", "image/jpeg", "image/gif"]);

export type StampImageData = { blob: Blob; mime: string; base64: string; size: number };

async function encode(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), type, quality));
}

export async function toStampImage(file: File): Promise<StampImageData> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(`「${file.name}」を開けませんでした。画像ファイルを選んでください。`);
  });
  let maxSide = 512;
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("この端末では画像を変換できません。");
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.92, 0.85, 0.75, 0.6]) {
        const blob = await encode(canvas, "image/webp", quality);
        if (blob && ALLOWED.has(blob.type) && blob.size <= STAMP_MAX_BYTES) {
          return { blob, mime: blob.type, base64: bytesToB64(new Uint8Array(await blob.arrayBuffer())), size: blob.size };
        }
      }
      // 300KB に収まらなければ、少し小さくしてやり直す
      maxSide = Math.round(maxSide * 0.8);
    }
  } finally {
    bitmap.close();
  }
  throw new Error(`「${file.name}」を300KB以下にできませんでした。別の画像を選んでください。`);
}

// 見本（一覧・詳細で誰にでも見せる小さい画像）。暗号化しない。80KB 以下の WebP を base64 で返す
export async function toStampPreview(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(`「${file.name}」を開けませんでした。`);
  });
  try {
    let maxSide = 160;
    for (let attempt = 0; attempt < 4; attempt++) {
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("この端末では見本を作れません。");
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.8, 0.65, 0.5]) {
        const blob = await encode(canvas, "image/webp", quality);
        if (blob && blob.type === "image/webp" && blob.size <= 80 * 1024) {
          return bytesToB64(new Uint8Array(await blob.arrayBuffer()));
        }
      }
      maxSide = Math.round(maxSide * 0.8);
    }
    throw new Error(`「${file.name}」の見本を作れませんでした。`);
  } finally {
    bitmap.close();
  }
}
