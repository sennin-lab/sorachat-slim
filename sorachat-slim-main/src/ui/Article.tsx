import type { CSSProperties } from 'react';

export type ArticleProps = {
  title: string;
  excerpt: string;
  tag?: string;
  /** Any CSS background value for the cover area. */
  cover?: string;
  author: { name: string; color: string };
  readMinutes?: number;
  date?: string;
  /** Position in a list, used to stagger the entrance. */
  index?: number;
  onOpen?: () => void;
  className?: string;
};

/** Article card: cover with a light sweep on hover, tag, title, excerpt and byline. Lifts on hover. */
export function Article({
  title,
  excerpt,
  tag,
  cover = 'linear-gradient(135deg,#4285f4,#7cacf8)',
  author,
  readMinutes,
  date,
  index = 0,
  onOpen,
  className = '',
}: ArticleProps) {
  return (
    <article
      className={`ui-art ${className}`}
      style={{ '--i': index } as CSSProperties}
      onClick={onOpen}
      role={onOpen ? 'button' : undefined}
      tabIndex={onOpen ? 0 : undefined}
    >
      <div className="ui-art-cover" style={{ background: cover }} />
      <div className="ui-art-body">
        {tag && <span className="ui-art-tag">{tag}</span>}
        <h3 className="ui-art-title">{title}</h3>
        <p className="ui-art-excerpt">{excerpt}</p>
        <div className="ui-art-meta">
          <span className="ui-av-sm" style={{ background: author.color }}>
            {author.name.charAt(0)}
          </span>
          <span>{author.name}</span>
          {readMinutes !== undefined && <span>・ {readMinutes}分で読めます</span>}
          {date && <span>・ {date}</span>}
        </div>
      </div>
    </article>
  );
}
