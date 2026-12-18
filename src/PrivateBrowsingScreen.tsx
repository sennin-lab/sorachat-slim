// 非公開ブラウズ（プライベートモード）では、アプリを使えないことを伝える画面
export function PrivateBrowsingScreen() {
  return (
    <main className="private-screen">
      <strong className="private-title">SoraChat</strong>
      <p>非公開ブラウズ（プライベートモード）では使えません。</p>
      <p className="muted small">通常のウィンドウで開き直してください。</p>
    </main>
  );
}
