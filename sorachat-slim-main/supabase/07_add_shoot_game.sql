-- ミニゲームの種類に「シューティング（shoot）」を追加する
-- 06 を実行していない場合も、この 07 だけで dice / mine / shoot の全部が使える
alter table public.sc_games drop constraint if exists sc_games_kind_check;
alter table public.sc_games add constraint sc_games_kind_check
  check (kind in ('tictactoe', 'quiz', 'janken', 'guess', 'tap', 'reflex', 'dice', 'mine', 'shoot'));
