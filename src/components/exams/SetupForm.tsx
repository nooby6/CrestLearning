"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { toast } from "react-toastify";
import { FileUp, Keyboard, Loader2 } from "lucide-react";
import { createAssessment, updateAssessment, type SetupInputT } from "@/lib/actions/exams";
import { CheckList } from "@/components/ui/CheckList";

export type SetupStudent = { id: string; firstName: string; lastName: string; meta?: string; groupIds: number[] };
export type SetupSubject = { id: number; name: string; students: SetupStudent[]; groups: { id: number; name: string }[] };
export type SetupValues = {
  title: string;
  kind: "EXAM" | "CAT";
  subjectId: number | null;
  levelId: number | null;
  answerMode: "ONLINE" | "UPLOAD";
  durationMinutes: string;
  opensAt: string;
  closesAt: string;
  instructions: string;
  studentIds: string[];
};

/** Title, type, subject, who sits it, when, and how students answer. */
export function SetupForm({
  assessmentId,
  initial,
  subjects,
  levels,
  published = false,
}: {
  assessmentId?: number;
  initial?: SetupValues;
  subjects: SetupSubject[];
  levels: { id: number; name: string }[];
  published?: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState<SetupValues>(
    initial ?? {
      title: "",
      kind: "CAT",
      subjectId: subjects.length === 1 ? subjects[0].id : null,
      levelId: null,
      answerMode: "ONLINE",
      durationMinutes: "40",
      opensAt: "",
      closesAt: "",
      instructions: "",
      studentIds: [],
    },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const set = (p: Partial<SetupValues>) => {
    setV((x) => ({ ...x, ...p }));
    setErrors({});
  };
  const subject = subjects.find((s) => s.id === v.subjectId);
  const students = useMemo(() => subject?.students ?? [], [subject]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const input: SetupInputT = {
      title: v.title,
      kind: v.kind,
      subjectId: v.subjectId as number,
      levelId: v.levelId,
      answerMode: v.answerMode,
      durationMinutes: v.durationMinutes ? Number(v.durationMinutes) : null,
      opensAt: v.opensAt || null,
      closesAt: v.closesAt || null,
      instructions: v.instructions || null,
      studentIds: v.studentIds,
    };
    start(async () => {
      const r = assessmentId ? await updateAssessment(assessmentId, input) : await createAssessment(input);
      if (!r.ok) {
        setErrors(r.fieldErrors ?? {});
        toast.error(r.error);
        return;
      }
      toast.success(r.message);
      if (!assessmentId && r.data) router.push(`/teacher/exams/${r.data.id}`);
      else router.refresh();
    });
  };
  const err = (k: string) => errors[k] && <p className="mt-1 text-xs text-rose-600">{errors[k]}</p>;

  const segment = <T extends string>(name: string, value: T, options: { value: T; label: string; icon?: typeof Keyboard; hint?: string }[], onPick: (v: T) => void, disabled = false) => (
    <div role="radiogroup" aria-label={name} className={clsx("grid gap-px border border-line bg-line", options.length === 2 ? "grid-cols-2" : "grid-cols-3")}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={disabled}
          onClick={() => onPick(o.value)}
          className={clsx(
            "flex flex-col items-start gap-0.5 px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
            value === o.value ? "bg-navy-800 text-white" : "bg-white text-navy-700 hover:bg-navy-50",
          )}
        >
          <span className="flex items-center gap-1.5 text-sm font-semibold">
            {o.icon && <o.icon className="h-4 w-4" aria-hidden />} {o.label}
          </span>
          {o.hint && <span className={clsx("text-xs", value === o.value ? "text-navy-100" : "text-navy-400")}>{o.hint}</span>}
        </button>
      ))}
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-[1fr_220px]">
        <div>
          <label className="label" htmlFor="ex-title">
            Title <span className="text-rose-600">*</span>
          </label>
          <input id="ex-title" className="input" placeholder="e.g. Forces and motion CAT" value={v.title} onChange={(e) => set({ title: e.target.value })} />
          {err("title")}
        </div>
        <div>
          <span className="label">Type</span>
          {segment("Type", v.kind, [
            { value: "CAT", label: "CAT" },
            { value: "EXAM", label: "Exam" },
          ], (kind) => set({ kind }), published)}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="ex-subject">
            Subject <span className="text-rose-600">*</span>
          </label>
          <select
            id="ex-subject"
            className="input"
            value={v.subjectId ?? ""}
            disabled={published}
            onChange={(e) => set({ subjectId: e.target.value ? Number(e.target.value) : null, studentIds: [] })}
          >
            <option value="">Choose a subject</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          {err("subjectId")}
        </div>
        <div>
          <label className="label" htmlFor="ex-level">
            Level <span className="font-normal text-navy-300">optional</span>
          </label>
          <select id="ex-level" className="input" value={v.levelId ?? ""} onChange={(e) => set({ levelId: e.target.value ? Number(e.target.value) : null })}>
            <option value="">Any</option>
            {levels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <div className="mb-1 flex flex-wrap items-end justify-between gap-2">
          <span className="label mb-0">
            Who sits it <span className="text-rose-600">*</span>
          </span>
          {subject && (
            <span className="flex flex-wrap gap-2 text-xs">
              {subject.groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className="font-semibold text-navy-600 underline-offset-2 hover:underline"
                  onClick={() => set({ studentIds: Array.from(new Set([...v.studentIds, ...students.filter((s) => s.groupIds.includes(g.id)).map((s) => s.id)])) })}
                >
                  Add {g.name}
                </button>
              ))}
              {students.length > 1 && (
                <button type="button" className="font-semibold text-navy-600 underline-offset-2 hover:underline" onClick={() => set({ studentIds: students.map((s) => s.id) })}>
                  Everyone
                </button>
              )}
            </span>
          )}
        </div>
        {subject ? (
          <CheckList
            options={students.map((s) => ({ id: s.id, label: `${s.firstName} ${s.lastName}`, hint: s.meta }))}
            value={v.studentIds}
            onChange={(studentIds) => set({ studentIds })}
            empty="You have no students in this subject yet."
          />
        ) : (
          <p className="text-sm text-navy-400">Choose the subject first.</p>
        )}
        {err("studentIds")}
      </div>

      <div>
        <span className="label">How students answer</span>
        {segment("How students answer", v.answerMode, [
          { value: "ONLINE", label: "Type answers in the portal", icon: Keyboard, hint: "Multiple choice and numbers mark themselves; written answers are marked by AI" },
          { value: "UPLOAD", label: "Write on paper, upload it", icon: FileUp, hint: "Students upload a PDF or photos of their script; AI reads the handwriting and marks it" },
        ], (answerMode) => set({ answerMode }), published)}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor="ex-dur">
            Time allowed (minutes)
          </label>
          <input id="ex-dur" className="input tabular-nums" inputMode="numeric" placeholder="No limit" value={v.durationMinutes} onChange={(e) => set({ durationMinutes: e.target.value.replace(/\D/g, "").slice(0, 3) })} />
          <p className="mt-1 text-xs text-navy-400">Counts from when each student starts.</p>
        </div>
        <div>
          <label className="label" htmlFor="ex-open">
            Opens
          </label>
          <input id="ex-open" type="datetime-local" className="input" value={v.opensAt} onChange={(e) => set({ opensAt: e.target.value })} />
          <p className="mt-1 text-xs text-navy-400">Empty: as soon as you publish.</p>
          {err("opensAt")}
        </div>
        <div>
          <label className="label" htmlFor="ex-close">
            Closes
          </label>
          <input id="ex-close" type="datetime-local" className="input" value={v.closesAt} onChange={(e) => set({ closesAt: e.target.value })} />
          <p className="mt-1 text-xs text-navy-400">Nobody can start or hand in after this.</p>
          {err("closesAt")}
        </div>
      </div>

      <div>
        <label className="label" htmlFor="ex-instr">
          Instructions for students <span className="font-normal text-navy-300">optional</span>
        </label>
        <textarea id="ex-instr" rows={3} className="input resize-y" placeholder="e.g. Answer all questions. Show your working. Calculators allowed." value={v.instructions} onChange={(e) => set({ instructions: e.target.value })} />
      </div>

      <div className="flex justify-end">
        <button type="submit" className="btn-primary min-w-[160px]" disabled={pending}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : assessmentId ? "Save details" : "Continue to questions"}
        </button>
      </div>
    </form>
  );
}
