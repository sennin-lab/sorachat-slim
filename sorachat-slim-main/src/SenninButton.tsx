import { RobotFace } from "./robot";
import { SENNIN_LOGIN_URL } from "./senninLink";

// 「SenninAccountでログイン」のボタン。ログイン・新規登録の両方の画面で使う
// （仙人アカウントで認証すると、連携済みのアカウントに入るか、なければ新しく作る）
export function SenninButton({ label = "SenninAccountでログイン", href = SENNIN_LOGIN_URL }: { label?: string; href?: string }) {
  return (
    <a className="m3-sennin" href={href}>
      <span className="m3-sennin-mark" aria-hidden="true">
        <RobotFace />
      </span>
      <span className="m3-sennin-label">{label}</span>
    </a>
  );
}
