import type { CSSProperties } from 'react';

export type AvatarItem = { name: string; color: string };

export type AvatarGroupProps = {
  items: AvatarItem[];
  /** How many avatars to show before the +N badge. */
  max?: number;
  size?: number;
  className?: string;
};

/** Overlapping avatar stack with a +N overflow badge. Avatars pop in one by one and lift on hover. */
export function AvatarGroup({ items, max = 4, size = 46, className = '' }: AvatarGroupProps) {
  const shown = items.slice(0, max);
  const rest = items.length - shown.length;

  return (
    <div className={`ui-av-stack ${className}`}>
      {shown.map((it, i) => (
        <span
          key={`${it.name}-${i}`}
          className="ui-av"
          title={it.name}
          style={{ background: it.color, width: size, height: size, '--i': i } as CSSProperties}
        >
          {it.name.charAt(0)}
        </span>
      ))}
      {rest > 0 && (
        <span className="ui-av ui-av-more" style={{ width: size, height: size, '--i': shown.length } as CSSProperties}>
          +{rest}
        </span>
      )}
    </div>
  );
}
