# 転送量（egress）を減らす設定メモ

## 1. Cloudflare（無料プラン）を Render の前に置く
1. Cloudflare にドメインを追加し、ネームサーバーを切り替える（独自ドメインが必要）。
   ドメインが無い場合は Render の `*.onrender.com` のままでは Cloudflare を通せないため、先にドメインを用意する。
2. DNS に Render のホスト名を CNAME で登録し、**プロキシ（オレンジの雲）を ON** にする。
3. SSL/TLS は「フル（厳密）」を選ぶ。
4. Cloudflare は `/assets/*`（ビルドで版が付いた JS・CSS）と画像拡張子のファイルを既定でキャッシュする。
   これにより、それらの転送は Render を通らなくなる。

## 2. チャット画像・アイコンを Cloudflare に保存させる（キャッシュルール）
Cloudflare は既定では拡張子のないURL（`/api/dm/messages/…/image`）を保存しません。次のルールを作ります。

1. Cloudflare の「Caching」→「Cache Rules」→「Create rule」
2. 条件（Custom filter expression）に次を入力：
```
(starts_with(http.request.uri.path, "/api/dm/messages/") and ends_with(http.request.uri.path, "/image"))
or (starts_with(http.request.uri.path, "/api/users/") and ends_with(http.request.uri.path, "/avatar"))
or (starts_with(http.request.uri.path, "/api/dm/") and ends_with(http.request.uri.path, "/avatar"))
```
3. 動作：「Eligible for cache」→ Edge TTL は「Use cache-control header if present（オリジンの指定に従う）」。

アプリ側の指定：
- 版付きのアイコン（`?v=`）：`public, max-age=1年, immutable`
- チャット画像：送った日から3日（保存期間）が切れるまで。期限切れ・取り消し・管理者の削除のときは、アプリが Cloudflare のキャッシュを自動で消す。

### セキュリティ上の注意（必ず読んでください）
- 最初の取得は、ログインとメンバーの確認を通ったものだけが Cloudflare に保存されます（確認に失敗した応答は保存されません）。
- 一度保存されると、Cloudflare は同じURLへの要求に対して、サーバーの確認をせずに画像を返します。
  そのため、URL（メッセージID）を知っている人は、保存期間の間は画像を見られます。URL は推測できない UUID です。
- グループから抜けた人にも、保存期間の間は見える可能性があります（抜けた人が URL を知っている場合）。
  気になる場合は、この機能を使わず `Cache Rule` を削除して、従来の「本人だけ」の動きに戻してください（転送量は増えます）。

## 2-b. 削除用のAPIトークンを作る（キャッシュ消去のため）
1. Cloudflare →「My Profile」→「API Tokens」→「Create Token」→「Custom token」
2. 権限：Zone → Cache Purge → Purge。対象ゾーンは、このドメインだけにする。
3. 表示されたトークンを Render の環境変数 `CLOUDFLARE_API_TOKEN` に入れる。
4. ゾーンの ID（Overview 画面の右下 Zone ID）を `CLOUDFLARE_ZONE_ID` に入れる。
空のままでも動きますが、取り消した画像が CDN に最大3日残る点に注意してください。

## 3. Supabase の転送量
- 一覧・メッセージの取得は、差分取得（`?after=`）を使う（チャットを開くとき、保存済みの分は取り直さない）。
- Supabase ダッシュボードの「Egress」グラフで、REST（データ取得）かRealtime（通知）かを確認する。
  Realtime が多い場合は、通知に載せる項目を減らす。
