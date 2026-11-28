-- ミニゲームの種類に「ダイス勝負（dice）」「地雷ゲーム（mine）」を追加する
-- 既存の sc_games_kind_check を入れ替える（既存の行はそのまま使える）
alter table public.sc_games drop constraint if exists sc_games_kind_check;
alter table public.sc_games add constraint sc_games_kind_check
  check (kind in ('tictactoe', 'quiz', 'janken', 'guess', 'tap', 'reflex', 'dice', 'mine'));
