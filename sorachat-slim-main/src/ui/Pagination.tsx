export type PaginationProps = {
  page: number;
  total: number;
  onChange: (page: number) => void;
  prevLabel?: string;
  nextLabel?: string;
  className?: string;
};

/** Pagination with a sliding pill indicator behind the current page. */
export function Pagination({ page, total, onChange, prevLabel = '前へ', nextLabel = '次へ', className = '' }: PaginationProps) {
  const pages = Array.from({ length: total }, (_, i) => i + 1);

  return (
    <nav className={`ui-pager-bar ${className}`} aria-label="ページ送り">
      <button type="button" className="ui-pg-nav" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        ‹ {prevLabel}
      </button>
      <div className="ui-pager">
        {/* 38px button + 2px gap = 40px per page */}
        <span className="ui-pager-ind" style={{ transform: `translateX(${(page - 1) * 40}px)` }} />
        {pages.map((p) => (
          <button
            key={p}
            type="button"
            aria-current={p === page ? 'page' : undefined}
            className={`ui-page-btn ${p === page ? 'active' : ''}`}
            onClick={() => onChange(p)}
          >
            {p}
          </button>
        ))}
      </div>
      <button type="button" className="ui-pg-nav" disabled={page >= total} onClick={() => onChange(page + 1)}>
        {nextLabel} ›
      </button>
    </nav>
  );
}
