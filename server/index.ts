import compression from "compression";
import express from "express";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import multer from "multer";
import { accounts } from "./accounts.js";
import { admin, initializeAdminSessionSettings } from "./admin.js";
import { config } from "./config.js";
import { dm } from "./dm.js";
import { resumeGameTimers } from "./games.js";
import { friends } from "./friends.js";
import { notes } from "./notes.js";
import { openChats } from "./openchat.js";
import { push } from "./push.js";
import { senninai } from "./senninai.js";
import { stampMarket } from "./stampMarket.js";
import { senninPoints } from "./senninPoints.js";
import { blocks } from "./blocks.js";
import { board } from "./board.js";
import { calls } from "./calls.js";
import { surveys } from "./surveys.js";
import { youtube } from "./youtube.js";
import { memos } from "./memos.js";
import { feedback } from "./feedback.js";
import { christmas } from "./christmas.js";
import { startImageSweeper } from "./images.js";
import { BlockedError } from "./messages.js";
import { attachRealtime } from "./realtime.js";
import { initializeMaintenanceSettings, maintenanceGate } from "./maintenance.js";
import { getStatus } from "./status.js";
import { ipBanGate, reloadIpBans } from "./ipBans.js";
import { applySecurity } from "./security.js";

const app = express();
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

applySecurity(app);
// 転送量を減らす：JSON・HTML・JS・CSS を gzip / brotli で圧縮して送る（画像などは圧縮の効きが弱いので対象外にしない）
app.use(compression());

// BAN された IP は、管理者と状態表示を除いて /api を使えない（メンテナンスより前に止める）
app.use(ipBanGate);

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, name: "SoraChat" });
});

// サービス稼働状況（いつでも見られる。メンテナンス中も止めない）
app.get("/api/status", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(await getStatus());
});

// メンテナンスモードは管理者パネルから即時切り替え可能。
// /api/admin と /admin はメンテナンス中も利用できる。
app.use(maintenanceGate);

app.use("/api", accounts);
app.use("/api", dm);
app.use("/api", friends);
app.use("/api", notes);
app.use("/api", push);
app.use("/api", openChats);
app.use("/api", senninai);
app.use("/api", senninPoints);
app.use("/api", stampMarket);
app.use("/api", blocks);
app.use("/api", calls);
app.use("/api", surveys);
app.use("/api", admin);
app.use("/api", board);
app.use("/api", youtube);
app.use("/api", memos);
app.use("/api", feedback);
app.use("/api", christmas);
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "見つかりません。" });
});

const dist = path.join(root, "dist");
if (existsSync(path.join(dist, "index.html"))) {
  // ビルドで名前に版が入るファイル（/assets）は内容が変わらないので、長く覚えさせる
  app.use("/assets", express.static(path.join(dist, "assets"), { index: false, maxAge: "1y", immutable: true }));
  app.use(express.static(dist, { index: false, maxAge: "1h" }));
  app.use((req, res, next) => {
    if (req.method !== "GET") return next();
    res.sendFile(path.join(dist, "index.html"));
  });
}

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
    res.status(413).json({ error: "ファイルが大きすぎます。" });
    return;
  }
  if ((error as { type?: string })?.type === "entity.too.large") {
    res.status(413).json({ error: "送るデータが大きすぎます。" });
    return;
  }
  if (error instanceof BlockedError) {
    res.status(403).json({ error: error.message });
    return;
  }
  console.error(error);
  res.status(500).json({ error: "サーバーでエラーが発生しました。" });
});

const server = createServer(app);
attachRealtime(server);

server.listen(config.port, "0.0.0.0", () => {
  console.log(`SoraChat listening on ${config.port}`);
  initializeMaintenanceSettings().catch((error) => console.error("メンテナンス設定の初期化に失敗しました", error));
  initializeAdminSessionSettings().catch((error) => console.error("管理者のログイン状態の初期化に失敗しました", error));
  reloadIpBans().catch((error) => console.error("IP BAN の一覧を読めませんでした", error));
  // 再起動前に始まったミニゲームの制限時間を引き継ぐ
  startImageSweeper();
  resumeGameTimers().catch((error) => console.error("ミニゲームの制限時間を引き継げませんでした", error));
});
