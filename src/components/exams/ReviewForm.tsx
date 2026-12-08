"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { toast } from "react-toastify";
import { AlertTriangle, CheckCircle2, Loader2, RotateCw, Send } from "lucide-react";
import { markAgain, saveMarks } from "@/lib/actions/exams";

export type ReviewQuestion = {
  questionId: number;
  label: string;
  type: "MCQ" | "NUMERIC" | "SHORT" | "LONG";
  prompt: string;
  marks: number;
  correct: string | null;
  markScheme: string | null;
  response: string | null;
  transcript: string | null;
  autoScore: number | null;
  aiScore: number | null;
  aiReason: string | null;
  aiConfidence: string | null;
  finalScore: number | null;
  feedback: string | null;
};

const CONF = {
  high: ["Sure", "text-emerald-800 bg-emerald-50 ring-emerald-300"],
  medium: ["Check", "text-amber-900 bg-amber-50 ring-amber-300"],
  low: ["Unsure: please check", "text-rose-900 bg-rose-50 ring-rose-300"],
} as const;

/**
 * The teacher's check of one script: each answer with the suggested mark (automatic or AI, with its reason),
 * a box to change the mark, feedback for the student, then save or approve for the office.
 */
export function ReviewForm({
  attemptId,
  questions,
  teacherComment,
  status,
  aiStatus,
  aiError,
  officeNote,
  aiReady,
}: {
  attemptId: number;
  questions: ReviewQuestion[];
  teacherComment: string | null;
  status: string;
  aiStatus: string;
  aiError: string | null;
  officeNote: string | null;
  aiReady: boolean;
}) {
  const router = useRouter();
  const suggested = (q: ReviewQuestion) => q.autoScore ?? q.aiScore;
  const [scores, setScores] = useState<Record<number, string>>(() =>
    Object.fromEntries(questions.map((q) => [q.questionId, (q.finalScore ?? suggested(q))?.toString() ?? ""])),
  );
  const [feedback, setFeedback] = useState<Record<number, string>>(() => Object.fromEntries(questions.map((q) => [q.questionId, q.feedback ?? ""])));
  const [comment, setComment] = useState(teacherComment ?? "");
  const [pending, start] = useTransition();
  const locked = status === "RELEASED";
  const marking = status === "MARKING";

  useEffect(() => {
    if (!marking) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [marking, router]);

  const total = useMemo(() => questions.reduce((a, q) => a + (Number(scores[q.questionId]) || 0), 0), [questions, scores]);
  const max = questions.reduce((a, q) => a + q.marks, 0);
  const toCheck = questions.filter((q) => q.aiConfidence === "low" || (q.aiScore === null && q.autoScore === null && q.finalScore === null)).length;

  const submit = (approve: boolean) => {
    // The mark in each box is the teacher's mark (it starts as the suggestion); an empty box means not marked yet.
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
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> <span><span className="font-semibold">The office sent this back:</span> {officeNote}</span>
        </div>
      )}
      {marking && (
        <div className="flex items-center gap-2 border border-navy-200 bg-navy-50 px-4 py-3 text-sm text-navy-800">
          <Loader2 className="h-4 w-4 animate-spin" /> AI is reading and marking this script. This page updates by itself.
        </div>
      )}
      {aiStatus === "FAILED" && aiError && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <span>{aiError} You can mark it by hand below.</span>
          {aiReady && !locked && (
            <button
              type="button"
              className="btn-ghost"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await markAgain(attemptId);
                  r.ok ? (toast.success(r.message), router.refresh()) : toast.error(r.error);
                })
              }
            >
              <RotateCw className="h-4 w-4" /> Try AI marking again
            </button>
          )}
        </div>
      )}
      {toCheck > 0 && !marking && !locked && (
        <p className="flex items-center gap-2 border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {toCheck} {toCheck === 1 ? "answer needs" : "answers need"} your judgement: they are marked <span className="font-semibold">Unsure</span> or have no mark yet.
        </p>
      )}

      <ol className="space-y-3">
        {questions.map((q) => {
          const s = suggested(q);
          const conf = q.aiConfidence && q.aiConfidence in CONF ? CONF[q.aiConfidence as keyof typeof CONF] : null;
          const answerText = q.transcript ?? q.response;
          return (
            <li key={q.questionId} className={clsx("border bg-white", q.aiConfidence === "low" ? "border-rose-300" : "border-line")}>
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
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-navy-400">{q.transcript !== null ? "Read from the script" : "Student’s answer"}</p>
                    <p className={clsx("mt-0.5 whitespace-pre-line", answerText?.trim() ? "text-navy-900" : "italic text-navy-400")}>{answerText?.trim() || "No answer"}</p>
                  </div>
                  {(q.correct || q.markScheme) && (
                    <details className="text-xs text-navy-600">
                      <summary className="cursor-pointer font-semibold text-navy-500">Answer and mark scheme</summary>
                      {q.correct && <p className="mt-1">Correct: {q.correct}</p>}
                      {q.markScheme && <p className="mt-1 whitespace-pre-line">{q.markScheme}</p>}
                    </details>
                  )}
                  {(q.aiReason || q.autoScore !== null) && (
                    <div className="border-l-2 border-gold-400 pl-3 text-xs text-navy-700">
                      <p className="flex flex-wrap items-center gap-2 font-semibold">
                        {q.autoScore !== null && q.type !== "LONG" ? "Marked automatically" : "AI suggests"}: {s ?? "—"} / {q.marks}
                        {conf && <span className={clsx("px-1.5 py-0.5 text-[10px] ring-1 ring-inset", conf[1])}>{conf[0]}</span>}
                      </p>
                      {q.aiReason && <p className="mt-0.5">{q.aiReason}</p>}
                    </div>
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
              <button type="button" className="btn-ghost" disabled={pending || marking} onClick={() => submit(false)}>
                Save marks
              </button>
              <button type="button" className="btn-primary" disabled={pending || marking || status === "TEACHER_APPROVED"} onClick={() => submit(true)}>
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
