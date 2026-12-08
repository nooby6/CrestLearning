import clsx from "clsx";
import { countedScore } from "@/lib/exams";

type Q = { questionId: number; label: string; prompt: string; marks: number; correct: string | null; response: string | null; transcript: string | null; autoScore: number | null; aiScore: number | null; finalScore: number | null; feedback: string | null };

/** Released results: the total, each question's mark and feedback, and the teacher's comment. */
export function ResultView({ questions, score, maxScore, teacherComment, teacherName, showAnswers = true }: { questions: Q[]; score: number | null; maxScore: number; teacherComment: string | null; teacherName: string; showAnswers?: boolean }) {
  const pct = maxScore ? Math.round(((score ?? 0) / maxScore) * 100) : 0;
  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end justify-between gap-4 p-5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-navy-400">Result</p>
          <p className="font-display text-3xl font-extrabold tabular-nums text-navy-900">
            {score ?? 0} <span className="text-lg font-semibold text-navy-400">/ {maxScore}</span>
          </p>
        </div>
        <p className={clsx("font-display text-2xl font-bold tabular-nums", pct >= 70 ? "text-emerald-700" : pct >= 50 ? "text-gold-700" : "text-rose-700")}>{pct}%</p>
        {teacherComment && (
          <div className="w-full border-t border-line pt-3 text-sm text-navy-800">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-navy-400">{teacherName}’s comment</p>
            <p className="mt-1 whitespace-pre-line">{teacherComment}</p>
          </div>
        )}
      </div>
      <ol className="divide-y divide-line border border-line bg-white">
        {questions.map((q) => {
          const got = countedScore(q) ?? 0;
          const answer = q.transcript ?? q.response;
          return (
            <li key={q.questionId} className="grid gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_90px]">
              <div className="min-w-0 text-sm">
                <p className="text-navy-900">
                  <span className="mr-2 font-display font-bold">{q.label}</span>
                  <span className="whitespace-pre-line">{q.prompt}</span>
                </p>
                {showAnswers && (
                  <p className="mt-1 text-xs text-navy-600">
                    <span className="font-semibold">Answer:</span> {answer?.trim() || "No answer"}
                    {q.correct && got < q.marks && <span className="ml-2 text-emerald-700">Correct: {q.correct}</span>}
                  </p>
                )}
                {q.feedback && <p className="mt-1 border-l-2 border-gold-400 pl-2 text-xs text-navy-700">{q.feedback}</p>}
              </div>
              <p className={clsx("text-right font-semibold tabular-nums", got >= q.marks ? "text-emerald-700" : got > 0 ? "text-gold-700" : "text-rose-700")}>
                {got} / {q.marks}
              </p>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
