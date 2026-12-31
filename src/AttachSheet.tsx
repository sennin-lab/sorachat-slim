import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon";
import { useExitClose } from "./useExitClose";

// 「＋」から開くプルダウンメニュー
export function AttachSheet({
  onContact,
  onPoll,
  onGame,
  onStamp,
  onImage,
  onClose
}: {
  onContact: () => void;
  onPoll: () => void;
  // 画像を選ぶ（端末の写真から）
  onImage?: () => void;
  onStamp?: () => void;
  // グループのトークでだけ出す「ミニゲーム」
  onGame?: () => void;
  onClose: () => void;
}) {
  const { closing, close } = useExitClose(onClose);
  const [pos, setPos] = useState({ left: 14, bottom: 72 });

  useEffect(() => {
    // ＋ボタンのすぐ上に出す（キーボードの開閉にも追従）
    const place = () => {
      const r = document.querySelector(".composer .plus")?.getBoundingClientRect();
      if (r) setPos({ left: r.left, bottom: window.innerHeight - r.top + 10 });
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    place();
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      window.removeEventListener("keydown", onKey);
    };
  }, [close]);

  const items = [
    { label: "画像", icon: <i className="fa-solid fa-image" />, run: onImage },
    { label: "スタンプ", icon: <i className="fa-solid fa-face-smile" />, run: onStamp },
    { label: "連絡先", icon: <Icon name="card" size={20} />, run: onContact },
    { label: "投票", icon: <Icon name="poll" size={20} />, run: onPoll },
    { label: "ミニゲーム", icon: <Icon name="game" size={20} />, run: onGame }
  ];

  return createPortal(
    <div className={`attach-layer${closing ? " is-closing" : ""}`} onClick={() => close()}>
      <div className="attach-menu" role="menu" aria-label="添付" style={pos} onClick={(e) => e.stopPropagation()}>
        {items.map((item, i) =>
          item.run ? (
            <button type="button" role="menuitem" key={item.label} onClick={item.run} style={{ animationDelay: `${i * 35}ms` }}>
              <span aria-hidden="true">{item.icon}</span>
              {item.label}
            </button>
          ) : null
        )}
      </div>
    </div>,
    document.body
  );
}
