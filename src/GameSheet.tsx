import { Icon } from "./Icon";
import { useExitClose } from "./useExitClose";
import type { GameKind } from "./types";

const GAMES: { kind: GameKind; title: string; text: string }[] = [
  { kind: "tictactoe", title: "三目並べ", text: "2人対戦。先に3つ並べた人の勝ち" },
  { kind: "quiz", title: "早押しクイズ", text: "2〜8人。senninaiが毎回作る問題を早押しで答える（5問）" },
  { kind: "janken", title: "じゃんけん大会", text: "2〜10人。負けた人が抜けていき、最後の1人が優勝" },
  { kind: "guess", title: "数当て", text: "2〜10人。1〜100の秘密の数字を、ヒントを頼りに当てる" },
  { kind: "tap", title: "連打バトル", text: "2〜10人。10秒間に一番多くタップした人の勝ち" },
  { kind: "reflex", title: "反射神経バトル", text: "2〜8人。GOの合図で一番早く押した人が1点。3ラウンドの合計点で勝負" },
  { kind: "dice", title: "ダイス勝負", text: "2〜8人。3回勝負。全員がサイコロを振り、一番大きい目の人に1点（時間切れは自動で振る）" },
  { kind: "mine", title: "地雷ゲーム", text: "2〜8人。順番に9マスから1つ選ぶ。地雷を踏んだ人は脱落し、最後の1人の勝ち" },
  { kind: "shoot", title: "シューティング", text: "2〜8人。3回勝負。的は1〜5番のどこかに隠れている。全員が1つ選んで撃ち、的に当たった人に1点（時間切れは自動）" }
];

// 「＋」→「ミニゲーム」で開く。ゲームを選ぶとトークに募集が出る
export function GameSheet({ onPick, onClose }: { onPick: (kind: GameKind) => void; onClose: () => void }) {
  const { closing, close } = useExitClose(onClose);
  return (
    <div className={`sheet-backdrop${closing ? " is-closing" : ""}`} onClick={() => close()}>
      <div className={`sheet game-sheet${closing ? " is-closing" : ""}`} role="dialog" aria-label="ミニゲーム" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-title-row">
          <span />
          <strong>ミニゲーム</strong>
          <button type="button" className="icon-btn" onClick={() => close()} aria-label="閉じる">
            <Icon name="close" size={22} />
          </button>
        </div>
        <ul className="game-list">
          {GAMES.map((game) => (
            <li key={game.kind}>
              <button type="button" onClick={() => onPick(game.kind)}>
                <span className="game-list-title">{game.title}</span>
                <small>{game.text}</small>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
