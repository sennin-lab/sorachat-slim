// チャット履歴のキーワード検索で使う、文字の正規化と一致の判定（外部に依存しない純粋な関数）。
// 全角・半角の違い（ＡＢＣ→ABC、ｶﾀｶﾅ→カタカナ）と英字の大小を区別せずに探す。

export const normalizeForSearch = (text: string) => text.normalize("NFKC").toLowerCase();

/** 本文に検索語が含まれていれば、その前後を少し切り出した抜粋を返す。含まれていなければ null */
export function snippetOf(text: string | null, needle: string, radius = 40): string | null {
  if (!text || !needle) return null;
  const norm = normalizeForSearch(text);
  const at = norm.indexOf(needle);
  if (at < 0) return null;
  const start = Math.max(0, at - radius);
  const end = Math.min(norm.length, at + needle.length + radius);
  return (start > 0 ? "…" : "") + norm.slice(start, end) + (end < norm.length ? "…" : "");
}
