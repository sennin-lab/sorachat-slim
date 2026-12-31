import { type CSSProperties, type ReactNode } from "react";
import { Avatar } from "./Avatar";

// 友だち・検索結果・メンバーで共通に使う1行（LINE の友だちリストのような見た目）
export function UserRow({
  userId,
  hasAvatar,
  name,
  sub,
  right,
  onClick,
  check,
  index = 0
}: {
  userId: string;
  hasAvatar: boolean;
  name: string;
  sub?: string | null;
  right?: ReactNode;
  onClick?: () => void;
  // 指定されたときは行全体が選択用のチェック行になる
  check?: { checked: boolean; disabled?: boolean };
  index?: number;
}) {
  const avatar = <Avatar userId={userId} hasAvatar={hasAvatar} name={name} size={50} />;
  const main = (
    <>
      {avatar}
      <span className="row-text">
        <strong>{name}</strong>
        {sub && <small>{sub}</small>}
      </span>
    </>
  );
  const style = { "--i": Math.min(index, 14) } as CSSProperties;
  if (check) {
    return (
      <li className="user-li" style={style}>
        <button
          type="button"
          role="checkbox"
          aria-checked={check.checked}
          className={`user-row ${check.checked ? "checked" : ""}`}
          disabled={check.disabled}
          onClick={onClick}
        >
          {main}
          {right}
          <span className={`check-dot ${check.checked ? "on" : ""}`} aria-hidden="true" />
        </button>
      </li>
    );
  }
  // 右側にボタンがあり、かつ行全体も押せる行。ボタンの中にボタンは置けないので、行の本体だけを押せるようにする
  if (onClick && right) {
    return (
      <li className="user-li" style={style}>
        <div className="user-row with-right">
          <button type="button" className="user-main" onClick={onClick}>
            {main}
          </button>
          {right}
        </div>
      </li>
    );
  }
  if (onClick) {
    return (
      <li className="user-li" style={style}>
        <button type="button" className="user-row" onClick={onClick}>
          {main}
        </button>
      </li>
    );
  }
  return (
    <li className="user-li" style={style}>
      <div className="user-row">
        {main}
        {right}
      </div>
    </li>
  );
}
