"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { toast } from "react-toastify";
import { ArrowDown, ArrowUp, Check, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import {
  closeAssessment,
  deleteAssessment,
  deleteQuestion,
  moveQuestion,
  publishAssessment,
  readQuestionsFromPaper,
  saveQuestion,
  setExamFiles,
  type QuestionInputT,
} from "@/lib/actions/exams";
import { FileDrop } from "@/components/work/FileDrop";
import type { FileInfo } from "@/components/work/FileChip";

type QType = "MCQ" | "NUMERIC" | "SHORT" | "LONG";
export type EditorQuestion = {
  id: number;
  label: string;
  type: QType;
  prompt: string;
  options: string[];
  answer: string | null;
  tolerance: number | null;
  markScheme: string | null;
  marks: number;
};

const TYPES: { value: QType; label: string; hint: string }[] = [
  { value: "MCQ", label: "Multiple choice", hint: "Checked against the answer" },
  { value: "NUMERIC", label: "Number", hint: "Checked, with a tolerance" },
  { value: "SHORT", label: "Short answer", hint: "A word or phrase, checked" },
  { value: "LONG", label: "Written answer", hint: "You mark it" },
];
const letter = (i: number) => String.fromCharCode(65 + i);

function QuestionForm({ assessmentId, q, nextLabel, onDone }: { assessmentId: number; q?: EditorQuestion; nextLabel: string; onDone: () => void }) {
  const [type, setType] = useState<QType>(q?.type ?? "MCQ");
  const [label, setLabel] = useState(q?.label ?? nextLabel);
  const [prompt, setPrompt] = useState(q?.prompt ?? "");
  const [options, setOptions] = useState<string[]>(q?.options.length ? q.options : ["", "", "", ""]);
  const [answer, setAnswer] = useState(q?.answer ?? "");
  const [tolerance, setTolerance] = useState(q?.tolerance != null ? String(q.tolerance) : "");
  const [scheme, setScheme] = useState(q?.markScheme ?? "");
  const [marks, setMarks] = useState(String(q?.marks ?? 1));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();

  const save = () => {
    const input: QuestionInputT = {
      label,
      type,
      prompt,
      options: type === "MCQ" ? options.map((o) => o.trim()) : undefined,
      answer: type === "SHORT" ? answer.split(/\n/).map((x) => x.trim()).filter(Boolean).join("|") : answer,
      tolerance: tolerance ? Number(tolerance) : null,
      markScheme: scheme,
      marks: Number(marks) || 0,
    };
    start(async () => {
      const r = await saveQuestion(assessmentId, q?.id ?? null, input);
      if (!r.ok) {
        setErrors(r.fieldErrors ?? {});
        toast.error(r.error);
        return;
      }
      toast.success(r.message);
      onDone();
    });
  };
  const err = (k: string) => errors[k] && <p className="mt-1 text-xs text-rose-600">{errors[k]}</p>;

  return (
    <div className="space-y-4 border border-gold-300 bg-gold-50/40 p-4">
      <div role="radiogroup" aria-label="Question type" className="grid grid-cols-2 gap-px border border-line bg-line sm:grid-cols-4">
        {TYPES.map((t) => (
          <button
            key={t.value}
            type="button"
            role="radio"
            aria-checked={type === t.value}
            onClick={() => {
              setType(t.value);
              setAnswer("");
              setErrors({});
            }}
            className={clsx("px-3 py-2 text-left", type === t.value ? "bg-navy-800 text-white" : "bg-white text-navy-700 hover:bg-navy-50")}
          >
            <span className="block text-sm font-semibold">{t.label}</span>
            <span className={clsx("block text-[11px]", type === t.value ? "text-navy-100" : "text-navy-400")}>{t.hint}</span>
          </button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-[90px_1fr_90px]">
        <div>
          <label className="label" htmlFor="q-label">
            Number
          </label>
          <input id="q-label" className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="2(a)" />
          {err("label")}
        </div>
        <div>
          <label className="label" htmlFor="q-prompt">
            Question <span className="text-rose-600">*</span>
          </label>
          <textarea id="q-prompt" rows={3} className="input resize-y" value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Write the question as students should see it." />
          {err("prompt")}
        </div>
        <div>
          <label className="label" htmlFor="q-marks">
            Marks
          </label>
          <input id="q-marks" className="input tabular-nums" inputMode="numeric" value={marks} onChange={(e) => setMarks(e.target.value.replace(/\D/g, "").slice(0, 3))} />
          {err("marks")}
        </div>
      </div>

      {type === "MCQ" && (
        <fieldset>
          <legend className="label">Options · tick the correct one</legend>
          <div className="space-y-2">
            {options.map((o, i) => (
              <div key={i} className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label={`Option ${letter(i)} is correct`}
                  aria-pressed={answer === letter(i)}
                  onClick={() => setAnswer(letter(i))}
                  className={clsx(
                    "flex h-9 w-9 shrink-0 items-center justify-center border text-sm font-bold",
                    answer === letter(i) ? "border-emerald-600 bg-emerald-600 text-white" : "border-line bg-white text-navy-600 hover:border-navy-300",
                  )}
                >
                  {answer === letter(i) ? <Check className="h-4 w-4" /> : letter(i)}
                </button>
                <input className="input" value={o} onChange={(e) => setOptions(options.map((x, j) => (j === i ? e.target.value : x)))} placeholder={`Option ${letter(i)}`} />
                {options.length > 2 && (
                  <button
                    type="button"
                    className="p-1.5 text-navy-300 hover:text-rose-600"
                    aria-label={`Remove option ${letter(i)}`}
                    onClick={() => {
                      setOptions(options.filter((_, j) => j !== i));
                      setAnswer("");
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
          {options.length < 8 && (
            <button type="button" className="mt-2 text-xs font-semibold text-navy-600 hover:underline" onClick={() => setOptions([...options, ""])}>
              + Add an option
            </button>
          )}
          {err("options")}
          {err("answer")}
        </fieldset>
      )}
      {type === "NUMERIC" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="q-num">
              Correct answer <span className="text-rose-600">*</span>
            </label>
            <input id="q-num" className="input tabular-nums" inputMode="decimal" value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="e.g. 9.81" />
            {err("answer")}
          </div>
          <div>
            <label className="label" htmlFor="q-tol">
              Accept answers within ± <span className="font-normal text-navy-300">optional</span>
            </label>
            <input id="q-tol" className="input tabular-nums" inputMode="decimal" value={tolerance} onChange={(e) => setTolerance(e.target.value.replace(/[^\d.]/g, ""))} placeholder="e.g. 0.05" />
          </div>
        </div>
      )}
      {type === "SHORT" && (
        <div>
          <label className="label" htmlFor="q-short">
            Accepted answers <span className="text-rose-600">*</span> <span className="font-normal text-navy-400">one per line; capitals and full stops don’t matter</span>
          </label>
          <textarea id="q-short" rows={3} className="input resize-y" value={answer.split("|").join("\n")} onChange={(e) => setAnswer(e.target.value.split("\n").join("|"))} placeholder={"photosynthesis\nphoto-synthesis"} />
          {err("answer")}
        </div>
      )}
      <div>
        <label className="label" htmlFor="q-scheme">
          Mark scheme <span className="font-normal text-navy-300">optional · for you when marking, never shown to students</span>
        </label>
        <textarea
          id="q-scheme"
          rows={type === "LONG" ? 4 : 2}
          className="input resize-y"
          value={scheme}
          onChange={(e) => setScheme(e.target.value)}
          placeholder={type === "LONG" ? "e.g. 1 mark: states that moments are balanced. 1 mark: correct substitution (30 × 0.4). 1 mark: answer 12 N m with unit." : ""}
        />
        {err("markScheme")}
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={onDone}>
          Cancel
        </button>
        <button type="button" className="btn-primary min-w-[130px]" disabled={pending} onClick={save}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : q ? "Save question" : "Add question"}
        </button>
      </div>
    </div>
  );
}

/** The questions: add, edit, reorder, remove. Read-only once students have handed it in. */
export function QuestionEditor({ assessmentId, questions, editable, canRemove }: { assessmentId: number; questions: EditorQuestion[]; editable: boolean; canRemove: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState<number | "new" | null>(questions.length ? null : editable ? "new" : null);
  const [pending, start] = useTransition();
  const total = questions.reduce((a, q) => a + q.marks, 0);
  const nextLabel = String(questions.length + 1);
  const done = () => {
    setEditing(null);
    router.refresh();
  };
  return (
    <div className="space-y-3">
      {questions.length > 0 && (
        <ol className="divide-y divide-line border border-line">
          {questions.map((q, i) =>
            editing === q.id ? (
              <li key={q.id} className="p-3">
                <QuestionForm assessmentId={assessmentId} q={q} nextLabel={nextLabel} onDone={done} />
              </li>
            ) : (
              <li key={q.id} className="flex gap-3 px-3 py-3">
                <span className="w-12 shrink-0 font-display text-sm font-bold text-navy-900">{q.label}</span>
                <div className="min-w-0 flex-1">
                  <p className="whitespace-pre-line text-sm text-navy-900">{q.prompt}</p>
                  {q.type === "MCQ" && (
                    <ul className="mt-1.5 grid gap-1 text-xs sm:grid-cols-2">
                      {q.options.map((o, j) => (
                        <li key={j} className={clsx(q.answer === letter(j) ? "font-semibold text-emerald-700" : "text-navy-500")}>
                          {letter(j)}. {o} {q.answer === letter(j) && "✓"}
                        </li>
                      ))}
                    </ul>
                  )}
                  {q.type === "NUMERIC" && q.answer && (
                    <p className="mt-1 text-xs font-semibold text-emerald-700">
                      Answer {q.answer}
                      {q.tolerance ? ` ± ${q.tolerance}` : ""}
                    </p>
                  )}
                  {q.type === "SHORT" && q.answer && <p className="mt-1 text-xs font-semibold text-emerald-700">Accepts: {q.answer.split("|").join(" · ")}</p>}
                  {q.markScheme && <p className="mt-1 whitespace-pre-line text-xs text-navy-500">Marking: {q.markScheme}</p>}
                  {q.type !== "LONG" && !q.answer && <p className="mt-1 text-xs font-semibold text-amber-700">Add the correct answer, or make it a written answer you mark, before publishing.</p>}
                  {q.type === "LONG" && <p className="mt-1 text-[11px] font-semibold uppercase tracking-wider text-navy-400">You mark this</p>}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-xs font-semibold tabular-nums text-navy-500">
                    {q.marks} {q.marks === 1 ? "mark" : "marks"}
                  </span>
                  {editable && (
                    <span className="flex items-center">
                      <button type="button" className="p-1 text-navy-300 hover:text-navy-700 disabled:opacity-30" disabled={i === 0 || pending} aria-label="Move up" onClick={() => start(async () => void (await moveQuestion(q.id, -1)))}>
                        <ArrowUp className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        className="p-1 text-navy-300 hover:text-navy-700 disabled:opacity-30"
                        disabled={i === questions.length - 1 || pending}
                        aria-label="Move down"
                        onClick={() => start(async () => void (await moveQuestion(q.id, 1)))}
                      >
                        <ArrowDown className="h-4 w-4" />
                      </button>
                      <button type="button" className="p-1 text-navy-300 hover:text-navy-700" aria-label={`Edit question ${q.label}`} onClick={() => setEditing(q.id)}>
                        <Pencil className="h-4 w-4" />
                      </button>
                      {canRemove && (
                        <button
                          type="button"
                          className="p-1 text-navy-300 hover:text-rose-600"
                          aria-label={`Remove question ${q.label}`}
                          onClick={() =>
                            confirm(`Remove question ${q.label}?`) &&
                            start(async () => {
                              const r = await deleteQuestion(q.id);
                              r.ok ? toast.success(r.message) : toast.error(r.error);
                            })
                          }
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </span>
                  )}
                </div>
              </li>
            ),
          )}
        </ol>
      )}
      {questions.length > 0 && (
        <p className="text-right text-sm text-navy-600">
          {questions.length} {questions.length === 1 ? "question" : "questions"} · <span className="font-semibold tabular-nums text-navy-900">{total} marks</span>
        </p>
      )}
      {editable &&
        (editing === "new" ? (
          <QuestionForm assessmentId={assessmentId} nextLabel={nextLabel} onDone={done} />
        ) : (
          <button type="button" className="btn-ghost" onClick={() => setEditing("new")}>
            <Plus className="h-4 w-4" /> Add a question
          </button>
        ))}
    </div>
  );
}

/** Upload a past paper: its questions are read in at once. Upload the mark scheme: answers are filled in. */
export function PaperPanel({
  assessmentId,
  paper,
  markScheme,
  importStatus,
  importError,
  editable,
  hasQuestions,
}: {
  assessmentId: number;
  paper: FileInfo | null;
  markScheme: FileInfo | null;
  importStatus: "NONE" | "QUEUED" | "RUNNING" | "DONE" | "FAILED";
  importError: string | null;
  editable: boolean;
  hasQuestions: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const attach = (patch: { paperFileId?: string | null; markSchemeFileId?: string | null }) =>
    start(async () => {
      const r = await setExamFiles(assessmentId, patch);
      if (r.ok) {
        if (r.message && r.message !== "Saved") toast.success(r.message);
      } else toast.error(r.error);
      router.refresh();
    });
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <p className="label">Question paper (PDF)</p>
          <FileDrop purpose="exam" value={paper ? [paper] : []} onChange={(f) => attach({ paperFileId: f[0]?.id ?? null })} accept=".pdf" hint="Its questions are filled in below. Students can open it during the exam for diagrams." />
        </div>
        <div>
          <p className="label">Mark scheme (PDF)</p>
          <FileDrop purpose="exam" value={markScheme ? [markScheme] : []} onChange={(f) => attach({ markSchemeFileId: f[0]?.id ?? null })} accept=".pdf" hint="Fills in the answers. Never shown to students." />
        </div>
      </div>
      {pending && (
        <p className="flex items-center gap-2 text-sm text-navy-600">
          <Loader2 className="h-4 w-4 animate-spin" /> Reading the PDF…
        </p>
      )}
      {!pending && importStatus === "FAILED" && importError && <p className="border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{importError}</p>}
      {!pending && importStatus === "DONE" && editable && (
        <p className="border border-gold-300 bg-gold-50 px-3 py-2 text-sm text-navy-800">
          Questions were read from the paper. Check each one below: the wording, the marks, the question type and the correct answer. Diagrams aren’t copied, so students open the paper for those.
        </p>
      )}
      {editable && paper && hasQuestions && (
        <button
          type="button"
          className="text-xs font-semibold text-navy-600 underline-offset-2 hover:underline"
          disabled={pending}
          onClick={() =>
            confirm("Read the paper again? Its questions are added after the ones already here.") &&
            start(async () => {
              const r = await readQuestionsFromPaper(assessmentId);
              r.ok ? toast.success(r.message) : toast.error(r.error);
              router.refresh();
            })
          }
        >
          Read the paper again
        </button>
      )}
      {editable && paper && !hasQuestions && importStatus !== "FAILED" && !pending && (
        <button
          type="button"
          className="btn-primary"
          onClick={() =>
            start(async () => {
              const r = await readQuestionsFromPaper(assessmentId);
              r.ok ? toast.success(r.message) : toast.error(r.error);
              router.refresh();
            })
          }
        >
          Fill in the questions from the paper
        </button>
      )}
    </div>
  );
}

export function ExamStatusActions({ assessmentId, status, canDelete }: { assessmentId: number; status: "DRAFT" | "PUBLISHED" | "CLOSED"; canDelete: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>, ask?: string, after?: () => void) => {
    if (ask && !confirm(ask)) return;
    start(async () => {
      const r = await fn();
      if (r.ok) {
        toast.success(r.message);
        after ? after() : router.refresh();
      } else toast.error(r.error);
    });
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === "DRAFT" && (
        <button type="button" className="btn-primary" disabled={pending} onClick={() => run(() => publishAssessment(assessmentId), "Publish it? Students you chose will see it when it opens.")}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Publish
        </button>
      )}
      {status === "PUBLISHED" && (
        <button type="button" className="btn-ghost" disabled={pending} onClick={() => run(() => closeAssessment(assessmentId), "Close it now? Nobody else can start, and unfinished scripts are handed in as they are.")}>
          Close now
        </button>
      )}
      {canDelete && (
        <button type="button" className="btn-ghost text-rose-700" disabled={pending} onClick={() => run(() => deleteAssessment(assessmentId), "Delete this draft?", () => router.push("/teacher/exams"))}>
          Delete draft
        </button>
      )}
    </div>
  );
}
