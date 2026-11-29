-- 掲示板：返信への返信（何段でも）・いいね・投稿の詳細（スレッド）に対応
-- 実行順: 09_board.sql のあとに実行する
-- root_id は、その投稿が属する一番上の投稿の id（一番上の投稿自身は null）。
-- スレッド全体を1回で取るための列。parent_id は直下の返信を表す。

alter table public.sc_board_posts
  add column if not exists root_id uuid references public.sc_board_posts(id) on delete cascade;

-- 既存の返信（1段目）は、親がそのまま一番上の投稿になる
update public.sc_board_posts
  set root_id = parent_id
  where parent_id is not null and root_id is null;

create index if not exists sc_board_posts_root_idx on public.sc_board_posts (root_id, created_at);

create table if not exists public.sc_board_likes (
  post_id uuid not null references public.sc_board_posts(id) on delete cascade,
  user_id uuid not null references public.sc_users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index if not exists sc_board_likes_post_idx on public.sc_board_likes (post_id);

alter table public.sc_board_likes enable row level security;
revoke all on public.sc_board_likes from anon, authenticated;

notify pgrst, 'reload schema';
