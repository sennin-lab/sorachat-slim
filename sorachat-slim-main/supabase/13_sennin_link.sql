-- 13_sennin_link.sql：仙人アカウントの連携（既存のソラチャットのアカウントに紐づける）
-- 実行順: 12_admin_managers.sql のあとに実行する（何度実行しても安全です）
--
-- sc_users.sennin_id には、01_auth_users.sql で unique 制約がついている。
-- そのため、同じ仙人アカウントを二つのソラチャットに連携することは、データベース側でも防がれる。

-- 「連携の確認を今後表示しない」を選んだ人の印
alter table public.sc_users
  add column if not exists sennin_link_prompt_hidden boolean not null default false;

notify pgrst, 'reload schema';
