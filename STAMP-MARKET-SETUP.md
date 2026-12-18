# スタンプマーケット：設定と仕組み

## 全体の形

| 役割 | 置き場所 | 中身 |
|---|---|---|
| 購入・販売の窓口、鍵の配布、送付の許可 | ソラチャットのサーバー（`server/stampMarket.ts`） | 購入記録（Supabase）、ポイント消費 |
| 画像の保存・暗号化・配信 | Cloudflare Workers + D1（`stamp-market-worker/`） | 画像は AES-GCM で暗号化して保存 |
| 暗号化された画像の配信 | Cloudflare CDN（Workers の前に置く独自ドメイン） | 暗号文のみ。長期キャッシュ |
| 端末の保存 | IndexedDB（`packs`）（`src/stampPacks.ts`） | 暗号文と鍵（端末の外には出さない） |

### 安全の考え方

- **画像**：パックごとに新しい鍵を作り、画像ごとに乱数の IV で暗号化する。AAD に「パックID/画像ID」を入れるので、画像の差し替え・入れ替えは復号で検出される。
- **鍵**：`MASTER_KEY` で包んで D1 に保存する。鍵を返すのは、ソラチャットのサーバーが「購入した」か「送られてきた」と確かめた人だけ。`no-store` で返し、CDN には載せない。
- **CDN**：置かれるのは暗号文だけ。鍵がなければ読めないので、長くキャッシュしてよい（URL に版の番号が入る）。
- **購入**：仙人アカウントのポイントを消費してから購入記録を作る。同じ購入には同じ `idempotency_key` を付ける。
- **端末**：購入済み かつ 保存済みのパックだけをスタンプの一覧に出す。送られてきたパックは一度だけ取りに行き、そのまま保存する（購入していなければ一覧には出ない）。
- **非公開ブラウズ**：起動時に判定し、使えない画面を出す（`src/idb.ts` の `isPrivateBrowsing`、`src/App.tsx`）。

## 動作の流れ

1. **買う**：「その他」→「スタンプマーケット」→「買う」→ 購入 → ポイント消費 → 購入記録 → 鍵と暗号文を取得・保存 → 「使える」。
2. **売る**：画像を端末で縮める（長い辺 512px・1枚 300KB まで・WebP。できなければ PNG）→ 送信 → Workers が暗号化して保存。
3. **送る**：購入した人だけ送れる。送った時点で、チャットの相手に「鍵を受け取る許可」を出す。
4. **受け取る**：初回だけ、鍵と暗号文を取りに行く → 端末に保存 → 以後はサーバーを使わずに表示。一覧には出ない（購入していなければ）。
5. **ダウンロード**：購入済みで未保存のパックは「ダウンロードしてください」と出る。

## 設定

### 1. D1 とWorkers

```bash
cd stamp-market-worker
npm install
npx wrangler d1 create sorachat-stamps        # 出たIDを wrangler.toml の database_id に入れる
npm run db:init                                # schema.sql を適用
openssl rand -base64 32 | npx wrangler secret put MASTER_KEY
openssl rand -hex 32    | npx wrangler secret put INTERNAL_TOKEN   # ソラチャットの STAMP_MARKET_INTERNAL_TOKEN と同じ値
npm run deploy
```

- `ALLOWED_ORIGIN`（wrangler.toml）にソラチャットの URL を入れる。
- **`MASTER_KEY` は一度決めたら変えない**（変えると、保存済みの鍵が開けなくなる）。失くすと、全パックが使えなくなる。バックアップを取ること。

### 2. CDN

Workers の前に、独自ドメイン（例: `stamps.example.com`）を Cloudflare で向ける。`STAMP_MARKET_CDN_URL` にそのURLを入れる。

### 3. ソラチャット

1. Supabase で `supabase/14_stamp_market.sql` を実行する。
2. `.env` に `STAMP_MARKET_WORKER_URL`、`STAMP_MARKET_INTERNAL_TOKEN`、`STAMP_MARKET_CDN_URL` を入れる。
3. 必要なら `SENNIN_POINTS_URL` と `STAMP_SELLER_PERCENT` を決める。

## 仙人アカウント側に必要なポイントの窓口（要確認）

**ここは、仙人アカウントのプロジェクトに同じ形で作る必要があります**（まだ存在しないものとして作りました）。

- `POST {SENNIN_POINTS_URL}/spend`：Basic 認証（SENNIN_CLIENT_ID / SECRET）。本文 `{ user_id, amount, reason, idempotency_key }`。
  - 成功：200 系
  - ポイントが足りない：402
  - 同じ `idempotency_key` が処理済み：409（アプリには「処理中」と出る。成功扱いにはしない）
- `POST {SENNIN_POINTS_URL}/grant`：同じ形。販売者への入金と、購入の取り消し（返金）に使う。

`user_id` は、ソラチャットの連携済みの仙人アカウントのID（`sc_users.sennin_id`）です。窓口の形が違うときは `server/stampMarket.ts` の `pointsCall` を直してください。

## 既知の制限（正直に）

- **非公開ブラウズの判定は推測**です（IndexedDB が開けない・ファイルシステムAPIが使えない・保存領域が極端に小さい、で判定）。ブラウザが変わると効かなくなることがあります。各ブラウザの非公開ウィンドウで実際に確かめてください。ブラウザの外からの改造は防げません。
- **画像の暗号化は「配る経路」と「保存」を守るものです**。鍵は正しく使う端末に渡すので、画面を見られる人を完全には止められません。
- **GIF は1コマ目だけ**になります（静止画だけ販売）。
- **販売者の入金は既定 0％**です。決まったら `STAMP_SELLER_PERCENT` を変えてください。
- 購入の途中で通信が切れた場合、仙人アカウント側で処理済みになっていて、アプリでは「処理中」と出続けることがあります。その場合はサーバーのログ（`[stamp-market]`）から確認してください。
- パックの編集・削除は未実装です（登録したら変わりません）。
- D1 の BLOB の読み方は、実行環境によって配列・ArrayBuffer のどちらでも読めるようにしてあります。本番で一度、テストのパックを作って確かめてください。

## 動作確認の手順（本番前）

1. 非公開ウィンドウで開く → 「使えません」と出ること。
2. 売る（画像2枚）→ 買う → 「使える」になり、スタンプの一覧に出ること。
3. 別のアカウントで買わずに受け取る → 送られたスタンプが見え、一覧には出ないこと。
4. 受け取った人が買う → 一覧に出ること。
5. 通信を止めても、保存済みのパックのスタンプが表示されること（サーバーを使わない）。
6. ポイントが足りないアカウントで買う → 「ポイントが足りません」と出て、購入記録が増えないこと。

## スタンプショップ（追加分）

- **画面**：「その他」→「スタンプマーケット」。一覧（新着・評価順・価格順）、商品詳細（紹介・スタンプ一覧・評価とコメント）、作者ページ、出品ページ。デザインは Material Design 3（`src/shop.css`、`.shop-root` の中だけに効く）。
- **DB 追加**：
  - 新規の D1 は `schema.sql` をそのまま使う。既に入れた D1 には `stamp-market-worker/migrations-0002-description.sql` を実行する。
  - Supabase は `supabase/15_stamp_shop.sql` を実行する（評価・コメント）。
- **API 追加**：`GET /api/stamp-market/packs/:id`、`GET|POST /api/stamp-market/packs/:id/reviews`、`GET /api/stamp-market/authors/:id`。評価は購入した人だけ付けられ、自分の商品には付けられない。
- **決めていること**：購入していない人には、スタンプの画像は見せない（枠だけ出す）。見本の画像を出すには、暗号化しない小さな画像を別に用意する必要がある。
