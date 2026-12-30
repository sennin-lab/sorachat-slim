-- 15_stamp_shop.sql：スタンプショップの評価とコメント
-- 14_stamp_market.sql のあとに実行してください。何度実行しても安全です。
-- 評価は「購入した人」だけが付けられます（サーバーで確かめます）。

create table if not exists public.sc_stamp_reviews (
  pack_id uuid not null,
  user_id uuid not null references public.sc_users(id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  comment text not null default '' check (char_length(comment) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (pack_id, user_id)
);

create index if not exists sc_stamp_reviews_pack_idx on public.sc_stamp_reviews (pack_id, created_at desc);

alter table public.sc_stamp_reviews enable row level security;

notify pgrst, 'reload schema';
