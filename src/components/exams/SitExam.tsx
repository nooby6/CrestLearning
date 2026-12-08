"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { toast } from "react-toastify";
import { Check, Clock3, Loader2, Send } from "lucide-react";
import { saveAnswers, setScriptFiles, startAttempt, submitAttempt } from "@/lib/actions/exams";
import { FileDrop } from "@/components/work/FileDrop";
import type { FileInfo } from "@/components/work/FileChip";

export type SitQuestion = { id: number; label: string; type: "MCQ" | "NUMERIC" | "SHORT" | "LONG"; prompt: string; options: string[]; marks: number };
const letter = (i: number) => String.fromCharCode(65 + i);

export function StartButton({ assessmentId, label }: { assessmentId: number; label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="btn-primary min-w-[160px]"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await startAttempt(assessmentId);
          r.ok ? router.refresh() : toast.error(r.error);
        })
      }
    >
      {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : label}
    </button>
  );
}

/** Time left, counting down; calls onExpire once at zero. */
function Countdown({ deadline, onExpire }: { deadline: string | null; onExpire: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const fired = useRef(false);
  useEffect(() => {
    if (!deadline) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [deadline]);
  const left = deadline ? Math.max(0, +new Date(deadline) - now) : null;
  useEffect(() => {
    if (left === 0 && !fired.current) {
      fired.current = true;
      onExpire();
    }
  }, [left, onExpire]);
  if (left === null) return <span className="text-sm text-navy-500">No time limit</span>;
  const m = Math.floor(left / 60000);
  const s = Math.floor((left % 60000) / 1000);
  return (
    <span className={clsx("inline-flex items-center gap-1.5 font-display text-lg font-bold tabular-nums", left < 5 * 60000 ? "text-rose-700" : "text-navy-900")} role="timer" aria-live={left < 60000 ? "polite" : "off"}>
      <Clock3 className="h-5 w-5" aria-hidden /> {String(Math.floor(m / 60)).padStart(1, "0")}:{String(m % 60).padStart(2, "0")}:{String(s).padStart(2, "0")}
    </span>
  );
}

/** Answering online: answers save as you go, and are handed in when you finish or when time runs out. */
export function SitOnline({ attemptId, questions, initial, deadline }: { attemptId: number; questions: SitQuestion[]; initial: Record<number, string>; deadline: string | null }) {
  const router = useRouter();
  const [answers, setAnswers] = useState<Record<number, string>>(initial);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = useRef<Set<number>>(new Set());
  const [pending, start] = useTransition();
  const done = useRef(false);

  const flush = useCallback(async () => {
    if (!dirty.current.size || done.current) return;
    const ids = Array.from(dirty.current);
    dirty.current.clear();
    setSaving(true);
    const r = await saveAnswers(attemptId, ids.map((id) => ({ questionId: id, response: answers[id] ?? "" })));
    setSaving(false);
    if (r.ok) setSavedAt(Date.now());
    else ids.forEach((id) => dirty.current.add(id));
  }, [answers, attemptId]);

  useEffect(() => {
    const t = setTimeout(flush, 1500);
    return () => clearTimeout(t);
  }, [answers, flush]);

  const handIn = useCallback(
    (auto = false) =>
      start(async () => {
        done.current = true;
        const r = await submitAttempt(attemptId, questions.map((q) => ({ questionId: q.id, response: answers[q.id] ?? "" })));
        if (r.ok) {
          toast.success(auto ? "Time is up · your answers were handed in" : r.message);
          router.refresh();
        } else {
          done.current = false;
          toast.error(r.error);
        }
      }),
    [answers, attemptId, questions, router],
  );

  const answered = questions.filter((q) => (answers[q.id] ?? "").trim()).length;
  const set = (id: number, v: string) => {
    dirty.current.add(id);
    setAnswers((a) => ({ ...a, [id]: v }));
  };

  return (
    <div className="space-y-4">
      <div className="sticky top-2 z-10 flex flex-wrap items-center justify-between gap-3 border border-line bg-white/95 px-4 py-3 shadow-sm backdrop-blur">
        <Countdown deadline={deadline} onExpire={() => handIn(true)} />
        <span className="text-sm text-navy-500">
          {answered} of {questions.length} answered ·{" "}
          {saving ? "saving…" : savedAt ? (
            <span className="inline-flex items-center gap-1 text-emerald-700">
              <Check className="h-3.5 w-3.5" /> saved
            </span>
          ) : (
            "answers save as you type"
          )}
        </span>
      </div>
      <ol className="space-y-4">
        {questions.map((q) => (
          <li key={q.id} className="card p-5">
            <div className="mb-3 flex items-start justify-between gap-3">
              <p className="whitespace-pre-line text-navy-900">
                <span className="mr-2 font-display font-bold">{q.label}</span>
                {q.prompt}
              </p>
              <span className="shrink-0 text-xs font-semibold text-navy-500">
                [{q.marks} {q.marks === 1 ? "mark" : "marks"}]
              </span>
            </div>
            {q.type === "MCQ" ? (
              <div role="radiogroup" aria-label={`Question ${q.label}`} className="grid gap-2 sm:grid-cols-2">
                {q.options.map((o, i) => (
                  <button
                    key={i}
                    type="button"
                    role="radio"
                    aria-checked={answers[q.id] === letter(i)}
                    onClick={() => set(q.id, letter(i))}
                    className={clsx(
                      "flex items-start gap-2 border px-3 py-2 text-left text-sm transition-colors",
                      answers[q.id] === letter(i) ? "border-navy-800 bg-navy-800 text-white" : "border-line bg-white text-navy-800 hover:border-navy-300",
                    )}
                  >
                    <span className="font-bold">{letter(i)}.</span> {o}
                  </button>
                ))}
              </div>
            ) : q.type === "LONG" ? (
              <textarea
                className="input resize-y"
                rows={6}
                value={answers[q.id] ?? ""}
                onChange={(e) => set(q.id, e.target.value)}
                aria-label={`Answer to question ${q.label}`}
                placeholder="Write your answer. Show your working."
              />
            ) : (
              <input
                className="input max-w-md"
                inputMode={q.type === "NUMERIC" ? "decimal" : undefined}
                value={answers[q.id] ?? ""}
                onChange={(e) => set(q.id, e.target.value)}
                aria-label={`Answer to question ${q.label}`}
                placeholder={q.type === "NUMERIC" ? "Your answer (a number)" : "Your answer"}
              />
            )}
          </li>
        ))}
      </ol>
      <div className="flex justify-end">
        <button
          type="button"
          className="btn-primary min-w-[180px]"
          disabled={pending}
          onClick={() => {
            const left = questions.length - answered;
            if (confirm(left ? `You haven’t answered ${left} ${left === 1 ? "question" : "questions"}. Hand in anyway? You can’t change answers after.` : "Hand in your answers? You can’t change them after.")) handIn();
          }}
        >
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Hand in
        </button>
      </div>
    </div>
  );
}

/** Writing on paper: upload a PDF or a photo of each page, in order, then hand in. */
export function SitUpload({ attemptId, initial, deadline }: { attemptId: number; initial: FileInfo[]; deadline: string | null }) {
  const router = useRouter();
  const [files, setFiles] = useState<FileInfo[]>(initial);
  const [busy, setBusy] = useState(false);
  const [pending, start] = useTransition();
  const done = useRef(false);

  const save = (next: FileInfo[]) => {
    setFiles(next);
    start(async () => {
      const r = await setScriptFiles(attemptId, next.map((f) => f.id));
      if (!r.ok) toast.error(r.error);
    });
  };
  const handIn = useCallback(
    (auto = false) =>
      start(async () => {
        if (done.current) return;
        done.current = true;
        const r = await submitAttempt(attemptId);
        if (r.ok) {
          toast.success(auto ? "Time is up · your pages were handed in" : r.message);
          router.refresh();
        } else {
          done.current = false;
          toast.error(r.error);
        }
      }),
    [attemptId, router],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border border-line bg-white px-4 py-3">
        <Countdown deadline={deadline} onExpire={() => handIn(true)} />
        <span className="text-sm text-navy-500">
          {files.length} {files.length === 1 ? "page" : "pages"} uploaded
        </span>
      </div>
      <div className="card space-y-3 p-5">
        <p className="text-sm text-navy-700">
          Write your answers on paper, numbering each question clearly. Then upload a PDF scan, or take a clear photo of each page in order. Make sure every page is flat, in focus and well lit.
        </p>
        <FileDrop purpose="script" multiple value={files} onChange={save} onBusyChange={setBusy} accept=".pdf,image/jpeg,image/png,image/webp" hint="PDF or photos (JPG, PNG). Pages are read in the order shown." />
      </div>
      <div className="flex justify-end">
        <button
          type="button"
          className="btn-primary min-w-[180px]"
          disabled={pending || busy || !files.length}
          onClick={() => confirm(`Hand in ${files.length} ${files.length === 1 ? "page" : "pages"}? You can’t add pages after.`) && handIn()}
        >
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Hand in
        </button>
      </div>
    </div>
  );
}
