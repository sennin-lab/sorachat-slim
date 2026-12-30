import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./Icon";
import { useExitClose } from "./useExitClose";

// 「＋」を押すと、そのボタンの上に開くプルダウンメニュー（シートではなく、ボタンから伸びる）
export function AttachMenu({
  anchorRef,
  onContact,
  onPoll,
  onImage,
  onStamp,
  onGame,
  onClose
}: {
  anchorRef: RefObject<HTMLElement>;
  onContact: () => void;
  onPoll: () => void;
  onImage?: () => void;
  onStamp?: () => void;
  onGame?: () => void;
  onClose: () => void;
}) {
  const { closing, close } = useExitClose(onClose, 180);
  const [pos, setPos] = useState<{ left: number; bottom: number }>({ left: 12, bottom: 90 });

  // ボタンの位置に合わせる（画面が変わっても追従）
  useLayoutEffect(() => {
    const place = () => {
      const r = anchorRef.current?.getBoundingClientRect();
      if (!r) return;
      setPos({ left: Math.max(8, r.left), bottom: window.innerHeight - r.top + 10 });
    };
    place();
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    return () => {
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
    };
  }, [anchorRef]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  const items: { key: string; label: string; icon: IconName; run: () => void }[] = [
    { key: "contact", label: "連絡先（SoraChat）", icon: "card", run: onContact },
    { key: "poll", label: "投票", icon: "poll", run: onPoll },
    ...(onImage ? [{ key: "image", label: "画像", icon: "image" as IconName, run: onImage }] : []),
    ...(onStamp ? [{ key: "stamp", label: "スタンプ", icon: "star" as IconName, run: onStamp }] : []),
    ...(onGame ? [{ key: "game", label: "ミニゲーム", icon: "game" as IconName, run: onGame }] : [])
  ];

  return createPortal(
    <>
      <div className={`attach-scrim${closing ? " is-closing" : ""}`} onClick={() => close()} aria-hidden="true" />
      <div
        className={`attach-menu${closing ? " is-closing" : ""}`}
        role="menu"
        aria-label="添付"
        style={{ left: pos.left, bottom: pos.bottom }}
      >
        {items.map((it, i) => (
          <button
            key={it.key}
            type="button"
            role="menuitem"
            className="attach-menu-item"
            style={{ "--i": i } as React.CSSProperties}
            onClick={it.run}
          >
            <span className="attach-menu-icon">
              <Icon name={it.icon} size={18} />
            </span>
            <span>{it.label}</span>
          </button>
        ))}
      </div>
    </>,
    document.body
  );
}
