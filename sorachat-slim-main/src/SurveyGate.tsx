import { useEffect, useState } from "react";
import { ApiError, api, post } from "./api";

// 利用者に配信されたアンケート（回答の形）
export type SurveyQuestion = { id: string; text: string; type: "single" | "multi" | "text"; options: string[]; required: boolean };
export type SurveyView = { id: string; title: string; description: string; questions: SurveyQuestion[] };
type Answer = number | number[] | string;

const messageOf = (err: unknown) => (err instanceof ApiError ? err.message : "送信できませんでした。通信状態を確認してください。");

// アプリを開いたときに、未回答のアンケートを必須の回答画面として出す。
// 閉じる手段はなく、回答を送るまで使えない（背景を押しても閉じない）
export function SurveyGate() {
  const [survey, setSurvey] = useState<SurveyView | null>(null);
  useEffect(() => {
    api<{ survey: SurveyView | null }>("/api/surveys/pending")
      .then((data) => setSurvey(data.survey))
      .catch(() => setSurvey(null));
  }, []);
  if (!survey) return null;
  return (
    <SurveyWindow
      key={survey.id}
      survey={survey}
      onAnswered={() => {
        // 次の配信中のアンケートがあれば、続けて出す
        api<{ survey: SurveyView | null }>("/api/surveys/pending")
          .then((data) => setSurvey(data.survey))
          .catch(() => setSurvey(null));
      }}
    />
  );
}

function SurveyWindow({ survey, onAnswered }: { survey: SurveyView; onAnswered: () => void }) {
  const [answers, setAnswers] = useState<Record<string, Answer | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const setAnswer = (id: string, value: Answer | undefined) => setAnswers((a) => ({ ...a, [id]: value }));

  // 必須の質問がすべて答えられているか（送る前に確かめる）
  const answered = (q: SurveyQuestion) => {
    const v = answers[q.id];
    if (q.type === "text") return typeof v === "string" && v.trim().length > 0;
    if (q.type === "single") return typeof v === "number";
    return Array.isArray(v) && v.length > 0;
  };
  const ready = survey.questions.every((q) => !q.required || answered(q));

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await api(`/api/surveys/${survey.id}/answer`, post({ answers }));
      onAnswered();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="survey-backdrop">
      <div className="survey-window" role="dialog" aria-modal="true" aria-labelledby="survey-title">
        <header className="survey-head">
          <strong id="survey-title">{survey.title}</strong>
          <p className="survey-badge">必須のアンケートです。回答するとアプリを使えます</p>
        </header>
        <div className="survey-body">
          {survey.description && <p className="survey-desc">{survey.description}</p>}
          {survey.questions.map((q, i) => (
            <section key={q.id}>
              <p className="survey-q-text">
                {i + 1}. {q.text}
                {q.required && <em className="survey-req">必須</em>}
              </p>
              {q.type === "text" && (
                <textarea
                  className="survey-text"
                  maxLength={500}
                  value={(answers[q.id] as string | undefined) ?? ""}
                  onChange={(e) => setAnswer(q.id, e.target.value)}
                  placeholder="自由に書いてください"
                />
              )}
              {q.type === "single" &&
                q.options.map((option, j) => (
                  <label key={j} className="survey-opt">
                    <input type="radio" name={`${survey.id}-${q.id}`} checked={answers[q.id] === j} onChange={() => setAnswer(q.id, j)} />
                    <span>{option}</span>
                  </label>
                ))}
              {q.type === "multi" &&
                q.options.map((option, j) => {
                  const picked = Array.isArray(answers[q.id]) ? (answers[q.id] as number[]) : [];
                  return (
                    <label key={j} className="survey-opt">
                      <input
                        type="checkbox"
                        checked={picked.includes(j)}
                        onChange={(e) => setAnswer(q.id, e.target.checked ? [...picked, j] : picked.filter((p) => p !== j))}
                      />
                      <span>{option}</span>
                    </label>
                  );
                })}
            </section>
          ))}
        </div>
        <footer className="survey-foot">
          {error && <p className="error">{error}</p>}
          <button type="button" className="btn-primary" disabled={!ready || busy} onClick={() => void submit()}>
            {busy ? "送信中…" : "回答を送信"}
          </button>
        </footer>
      </div>
    </div>
  );
}
