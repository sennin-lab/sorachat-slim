-- メモ機能・お問い合わせ（/fordev）
-- 実行順: 10_board_thread_like.sql のあとに実行する

-- メモ：本人だけが読める（本文はサーバーで暗号化して保存）
create table if not exists public.sc_memos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.sc_users(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sc_memos_user_idx on public.sc_memos (user_id, updated_at desc);
alter table public.sc_memos enable row level security;
revoke all on public.sc_memos from anon, authenticated;

-- お問い合わせ・欲しい機能：管理者パネルで確認し、状態を変える
create table if not exists public.sc_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.sc_users(id) on delete cascade,
  kind text not null check (kind in ('contact', 'feature')),
  title text not null check (char_length(title) between 1 and 80),
  body text not null check (char_length(body) between 1 and 2000),
  contact text check (contact is null or char_length(contact) <= 120),
  status text not null default 'new' check (status in ('new', 'reviewing', 'done')),
  created_at timestamptz not null default now()
);
create index if not exists sc_feedback_status_idx on public.sc_feedback (status, created_at desc);
alter table public.sc_feedback enable row level security;
revoke all on public.sc_feedback from anon, authenticated;

notify pgrst, 'reload schema';
