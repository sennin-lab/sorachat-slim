import { api } from "./api";
import type { Me } from "./types";

// 仙人アカウントの連携に関する共通の処理（ログイン画面・連携の確認・設定で使う）

export const SENNIN_LOGIN_URL = "/api/auth/sennin/login";
export const SENNIN_LINK_URL = "/api/auth/sennin/link";

// 「次回表示する」を押したら、このタブを閉じるまで（＝次に開いたとき）まで出さない
const LATER_KEY = "sorachat-sennin-link-later";

// サーバーに仙人アカウントの設定があるか（無ければ、連携の案内は出さない）
export async function fetchSenninEnabled(): Promise<boolean> {
  try {
    const data = await api<{ sennin: boolean }>("/api/auth/options");
    return Boolean(data.sennin);
  } catch {
    return false;
  }
}

// 連携の確認を出すべきか。連携済み・「今後表示しない」・このセッションで「次回」を押した人には出さない
export function shouldAskSenninLink(me: Me, enabled: boolean): boolean {
  if (!enabled || me.sennin || me.senninLinkPromptHidden) return false;
  try {
    return sessionStorage.getItem(LATER_KEY) !== "1";
  } catch {
    return true;
  }
}

export function snoozeSenninLink() {
  try {
    sessionStorage.setItem(LATER_KEY, "1");
  } catch {
    // 保存できなくても、この画面では閉じる
  }
}
