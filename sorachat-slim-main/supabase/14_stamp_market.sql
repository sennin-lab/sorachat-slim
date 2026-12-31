-- 14_stamp_market.sql：スタンプマーケット（購入記録・送付の許可）
-- 13_sennin_link.sql のあとに実行してください。何度実行しても安全です。
-- スタンプの画像そのものは Cloudflare D1（stamp-market-worker）に保存します。ここには「誰が買ったか・誰に送られたか」だけを置きます。

-- 購入（仙人アカウントのポイントを使って買った記録）
create table if not exists public.sc_stamp_purchases (
  pack_id uuid not null,
  user_id uuid not null references public.sc_users(id) on delete cascade,
  price integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (pack_id, user_id)
);

-- 送付（このパックのスタンプが、チャットで送られてきた人）。送られた人は、一度だけ鍵をもらえる
create table if not exists public.sc_stamp_grants (
  pack_id uuid not null,
  user_id uuid not null references public.sc_users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (pack_id, user_id)
);

-- サーバーだけが読み書きする（アプリの画面からは直接見せない）
alter table public.sc_stamp_purchases enable row level security;
alter table public.sc_stamp_grants enable row level security;

notify pgrst, 'reload schema';
