import { useState } from "react";
import { useExitClose } from "./useExitClose";

export const imageSrc = (messageId: string) => `/api/dm/messages/${messageId}/image`;

// 送られた画像。吹き出しの中に収め、はみ出さない（タップの動きは ChatView の吹き出しで扱う）
export function ChatImage({ messageId }: { messageId: string }) {
  const [missing, setMissing] = useState(false);
  if (missing) return <p className="chat-image-missing">画像は期限切れで削除されました</p>;
  return (
    <img
      className="chat-image"
      src={imageSrc(messageId)}
      alt="送信された画像（タップで大きく表示）"
      loading="lazy"
      decoding="async"
      onError={() => setMissing(true)}
    />
  );
}

const removeText = (iso: string) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${d.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}`;
};

// 画像を画面いっぱいに大きく表示する。ダウンロードボタンつき。背景か「×」で閉じる
export function ImageViewer({ messageId, expiresAt, onClose }: { messageId: string; expiresAt: string | null; onClose: () => void }) {
  const { closing, close } = useExitClose(onClose);
  const src = imageSrc(messageId);
  return (
    <div className={`photo-viewer${closing ? " is-closing" : ""}`} role="dialog" aria-modal="true" aria-label="画像" onClick={() => close()}>
      <div className="photo-viewer-bar" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="photo-viewer-x" onClick={() => close()} aria-label="閉じる">
          ×
        </button>
        <a className="photo-viewer-download" href={`${src}?download=1`} download aria-label="画像をダウンロード">
          ダウンロード
        </a>
      </div>
      <img className="photo-viewer-img" src={src} alt="送信された画像" onClick={(e) => e.stopPropagation()} />
      {expiresAt && <p className="photo-viewer-note">{removeText(expiresAt)} に削除されます</p>}
    </div>
  );
}
