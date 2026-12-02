-- 管理人（フル管理者が任命する、機能を選んで渡せる管理者）
-- 実行順: 11_memos_feedback.sql のあとに実行する

-- 任命された人の利用者アカウントと、使える機能（permissions）。
-- appointed_by は任命した管理人。フル管理者が任命したときは null
create table if not exists public.sc_admin_managers (
  user_id uuid primary key references public.sc_users(id) on delete cascade,
  permissions text[] not null default '{}',
  appointed_by uuid references public.sc_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.sc_admin_managers enable row level security;
revoke all on public.sc_admin_managers from anon, authenticated;

notify pgrst, 'reload schema';
