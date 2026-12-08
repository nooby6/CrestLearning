"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { toast } from "react-toastify";
import { AlertTriangle, Check, CheckCircle2, Loader2, Send, X } from "lucide-react";
import { saveMarks } from "@/lib/actions/exams";

export type ReviewQuestion = {
  questionId: number;
  label: string;
  type: "MCQ" | "NUMERIC" | "SHORT" | "LONG";
  prompt: string;
  marks: number;
  correct: string | null;
  markScheme: string | null;
  response: string | null;
  autoScore: number | null;
  finalScore: number | null;
  feedback: string | null;
};

/**
 * The teacher marks one script: each answer next to the mark scheme, with multiple choice, numbers and short
 * answers already checked against it; written answers are the teacher's to mark. Then save, or approve for the office.
 */
export function ReviewForm({
  attemptId,
  questions,
  teacherComment,
  status,
  officeNote,
  uploaded,
}: {
  attemptId: number;
  questions: ReviewQuestion[];
  teacherComment: string | null;
  status: string;
  officeNote: string | null;
  /** Written on paper: the answers are on the uploaded pages, not typed. */
  uploaded: boolean;
}) {
  const router = useRouter();
  const [scores, setScores] = useState<Record<number, string>>(() =>
    Object.fromEntries(questions.map((q) => [q.questionId, (q.finalScore ?? q.autoScore)?.toString() ?? ""])),
  );
  const [feedback, setFeedback] = useState<Record<number, string>>(() => Object.fromEntries(questions.map((q) => [q.questionId, q.feedback ?? ""])));
  const [comment, setComment] = useState(teacherComment ?? "");
  const [pending, start] = useTransition();
  const locked = status === "RELEASED";

  const total = useMemo(() => questions.reduce((a, q) => a + (Number(scores[q.questionId]) || 0), 0), [questions, scores]);
  const max = questions.reduce((a, q) => a + q.marks, 0);
  const unmarked = questions.filter((q) => (scores[q.questionId] ?? "").trim() === "").length;

  const submit = (approve: boolean) => {
    // The mark in each box is the teacher's mark; an empty box means not marked yet.
    const answers = questions.map((q) => {
      const raw = scores[q.questionId]?.trim() ?? "";
      const n = raw === "" ? null : Number(raw);
      return { questionId: q.questionId, score: n === null || Number.isNaN(n) ? null : n, feedback: feedback[q.questionId] };
    });
    start(async () => {
      const r = await saveMarks(attemptId, { answers, teacherComment: comment }, approve);
      if (r.ok) {
        toast.success(r.message);
        router.refresh();
      } else toast.error(r.error);
    });
  };

  return (
    <div className="space-y-4">
      {officeNote && (
        <div className="flex gap-2 border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            <span className="font-semibold">The office sent this back:</span> {officeNote}
          </span>
        </div>
      )}
      {unmarked > 0 && !locked && (
        <p className="border border-navy-200 bg-navy-50 px-4 py-3 text-sm text-navy-900">
          {unmarked} {unmarked === 1 ? "answer is" : "answers are"} waiting for your mark.
        </p>
      )}

      <ol className="space-y-3">
        {questions.map((q) => {
          const checked = q.autoScore !== null && q.type !== "LONG";
          const right = checked && q.autoScore === q.marks;
          const empty = (scores[q.questionId] ?? "").trim() === "";
          return (
            <li key={q.questionId} className={clsx("border bg-white", empty && !locked ? "border-navy-400" : "border-line")}>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line bg-ivory px-4 py-2.5">
                <p className="text-sm text-navy-900">
                  <span className="mr-2 font-display font-bold">{q.label}</span>
                  <span className="whitespace-pre-line">{q.prompt}</span>
                </p>
                <span className="shrink-0 text-xs font-semibold text-navy-500">
                  {q.marks} {q.marks === 1 ? "mark" : "marks"}
                </span>
              </div>
              <div className="grid gap-4 p-4 md:grid-cols-[minmax(0,1fr)_220px]">
                <div className="space-y-2 text-sm">
                  {uploaded ? (
                    <p className="text-navy-500">On the uploaded pages above.</p>
                  ) : (
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-navy-400">Student’s answer</p>
                      <p className={clsx("mt-0.5 whitespace-pre-line", q.response?.trim() ? "text-navy-900" : "italic text-navy-400")}>{q.response?.trim() || "No answer"}</p>
                    </div>
                  )}
                  {(q.correct || q.markScheme) && (
                    <div className="border-l-2 border-gold-400 pl-3 text-xs text-navy-700">
                      {q.correct && (
                        <p>
                          <span className="font-semibold">Correct answer:</span> {q.correct}
                        </p>
                      )}
                      {q.markScheme && <p className="mt-0.5 whitespace-pre-line">{q.markScheme}</p>}
                    </div>
                  )}
                  {checked && (
                    <p className={clsx("inline-flex items-center gap-1 text-xs font-semibold", right ? "text-emerald-700" : "text-rose-700")}>
                      {right ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
                      {right ? "Matches the mark scheme" : "Doesn’t match the mark scheme"} · {q.autoScore} / {q.marks}
                    </p>
                  )}
                </div>
                <div className="space-y-2">
                  <label className="block">
                    <span className="label">Mark</span>
                    <span className="flex items-center gap-2">
                      <input
                        className="input w-24 tabular-nums"
                        inputMode="decimal"
                        value={scores[q.questionId] ?? ""}
                        disabled={locked}
                        onChange={(e) => setScores({ ...scores, [q.questionId]: e.target.value.replace(/[^\d.]/g, "").slice(0, 5) })}
                        aria-label={`Mark for question ${q.label}`}
                      />
                      <span className="text-sm text-navy-500">/ {q.marks}</span>
                    </span>
                  </label>
                  <label className="block">
                    <span className="label">Feedback for the student</span>
                    <textarea
                      className="input resize-y text-sm"
                      rows={2}
                      value={feedback[q.questionId] ?? ""}
                      disabled={locked}
                      onChange={(e) => setFeedback({ ...feedback, [q.questionId]: e.target.value })}
                      aria-label={`Feedback for question ${q.label}`}
                    />
                  </label>
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      <div className="card space-y-3 p-4">
        <label className="block">
          <span className="label">Overall comment for the student and parents</span>
          <textarea className="input resize-y" rows={3} value={comment} disabled={locked} onChange={(e) => setComment(e.target.value)} placeholder="What went well, and what to work on next." />
        </label>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="font-display text-lg font-bold tabular-nums text-navy-900">
            {total} / {max} <span className="text-sm font-semibold text-navy-500">({max ? Math.round((total / max) * 100) : 0}%)</span>
          </p>
          {!locked && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-ghost" disabled={pending} onClick={() => submit(false)}>
                Save marks
              </button>
              <button type="button" className="btn-primary" disabled={pending || status === "TEACHER_APPROVED"} onClick={() => submit(true)}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : status === "TEACHER_APPROVED" ? <CheckCircle2 className="h-4 w-4" /> : <Send className="h-4 w-4" />}
                {status === "TEACHER_APPROVED" ? "Approved · with the office" : "Approve and send to the office"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
