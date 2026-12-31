-- 18_stamp_pack_admin.sql：出品した人が変えた商品の設定（名前・紹介・価格・一覧から外しているか）
-- 14_stamp_market.sql のあとに実行してください。何度実行しても安全です。
-- 画像そのものは Cloudflare D1 にあり、ここは「上書きする設定」だけを持ちます。

create table if not exists public.sc_stamp_pack_admin (
  pack_id uuid primary key,
  name text,
  description text,
  price integer,
  hidden boolean not null default false,
  updated_at timestamptz not null default now()
);

-- サーバーだけが読み書きする
alter table public.sc_stamp_pack_admin enable row level security;

notify pgrst, 'reload schema';
