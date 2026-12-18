-- 16_sennin_points.sql：仙人アカウントのポイント連携（更新トークンは暗号化して保存）
-- 15_stamp_shop.sql のあとに実行してください。何度実行しても安全です。
alter table public.sc_users add column if not exists sennin_points_refresh text;
alter table public.sc_users add column if not exists sennin_points_linked_at timestamptz;
notify pgrst, 'reload schema';
