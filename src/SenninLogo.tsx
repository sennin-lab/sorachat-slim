// senninaccount のロゴ（Sennin Account のページと同じ形・同じ色の指定）
export function SenninLogo({ size = 28 }: { size?: number }) {
  return (
    <svg className="sennin-logo" viewBox="0 0 100 100" fill="none" width={size} height={size} aria-hidden="true">
      <rect width="100" height="100" rx="28" style={{ fill: "var(--primary)" }} />
      <circle cx="50" cy="42" r="12" style={{ stroke: "var(--on-primary)" }} strokeWidth={6} />
      <path d="M50 54V70" style={{ stroke: "var(--on-primary)" }} strokeWidth={6} strokeLinecap="round" />
    </svg>
  );
}
