-- 掲示板：カード状の投稿（画像・テキスト）と、投稿への返信
-- 実行順: 既存の 01〜08 のあとに実行する
-- parent_id が null の行は投稿、値がある行はその投稿への返信（返信は1段まで）

create table if not exists public.sc_board_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.sc_users(id) on delete cascade,
  parent_id uuid references public.sc_board_posts(id) on delete cascade,
  body text not null default '' check (char_length(body) <= 1000),
  image_path text,
  created_at timestamptz not null default now()
);
create index if not exists sc_board_posts_top_idx on public.sc_board_posts (created_at desc) where parent_id is null;
create index if not exists sc_board_posts_parent_idx on public.sc_board_posts (parent_id, created_at);

alter table public.sc_board_posts enable row level security;
revoke all on public.sc_board_posts from anon, authenticated;

notify pgrst, 'reload schema';
