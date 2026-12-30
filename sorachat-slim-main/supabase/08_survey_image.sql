-- 画像メッセージ（kind = image）を追加する
alter table public.sc_messages drop constraint if exists sc_messages_kind_check;
alter table public.sc_messages add constraint sc_messages_kind_check
  check (kind in ('text', 'contact', 'system', 'poll', 'game', 'call', 'stamp', 'image'));

-- アンケート：配信中（active）のものを、アプリを開いた人に必須の回答画面として出す
create table if not exists public.sc_surveys (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  questions jsonb not null,
  active boolean not null default false,
  published_at timestamptz,
  created_at timestamptz not null default now()
);

-- 回答：1人につき1アンケート1回（主キーで二重回答を防ぐ）。消えたユーザーの回答も消す
create table if not exists public.sc_survey_answers (
  survey_id uuid not null references public.sc_surveys(id) on delete cascade,
  user_id uuid not null references public.sc_users(id) on delete cascade,
  answers jsonb not null,
  answered_at timestamptz not null default now(),
  primary key (survey_id, user_id)
);
create index if not exists sc_survey_answers_user_idx on public.sc_survey_answers (user_id);

alter table public.sc_surveys enable row level security;
alter table public.sc_survey_answers enable row level security;
