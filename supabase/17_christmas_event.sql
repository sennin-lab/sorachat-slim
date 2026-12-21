-- クリスマスイベント（2026-12-22〜2027-01-07）。一度だけ実行する。

-- 特別ルーム（クリスマスルームとして登録した会話）
create table if not exists public.sc_christmas_rooms (
  conversation_id uuid primary key references public.sc_conversations(id) on delete cascade,
  created_by uuid not null references public.sc_users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- 予定（匿名）。投稿者の名前は画面に出さない
create table if not exists public.sc_christmas_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.sc_users(id) on delete cascade,
  body text not null,
  when_text text not null,
  place text not null default '',
  deleted boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists sc_christmas_plans_created on public.sc_christmas_plans (created_at desc);

-- 予定への回答（誰が何と答えたかは、本人以外には出さない）
create table if not exists public.sc_christmas_rsvps (
  plan_id uuid not null references public.sc_christmas_plans(id) on delete cascade,
  user_id uuid not null references public.sc_users(id) on delete cascade,
  answer text not null check (answer in ('yes', 'maybe', 'no')),
  created_at timestamptz not null default now(),
  primary key (plan_id, user_id)
);

-- 得点（連打バトルの回数）。同じゲームの同じ人は一度だけ
create table if not exists public.sc_christmas_scores (
  message_id uuid not null,
  conversation_id uuid not null references public.sc_conversations(id) on delete cascade,
  user_id uuid not null references public.sc_users(id) on delete cascade,
  points integer not null check (points >= 0),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);
create index if not exists sc_christmas_scores_created on public.sc_christmas_scores (created_at);

-- サーバーだけが使う（クライアントの直接アクセスは止める）
alter table public.sc_christmas_rooms enable row level security;
alter table public.sc_christmas_plans enable row level security;
alter table public.sc_christmas_rsvps enable row level security;
alter table public.sc_christmas_scores enable row level security;

notify pgrst, 'reload schema';
