"use client";

import { useState, useTransition } from "react";
import clsx from "clsx";
import { toast } from "react-toastify";
import { Check, Loader2 } from "lucide-react";
import { saveGroupLessonRecord } from "@/lib/actions/lessons";
import { ATTENDANCE_LABEL } from "@/lib/classroom";

type Att = keyof typeof ATTENDANCE_LABEL;

export type GroupRecordStudent = {
  sessionId: number;
  name: string;
  /** Attendance already on file (joined online, or recorded before). */
  attendance: Att | null;
  comment: string | null;
};

export type GroupExistingRecord = { topicsCovered: string; homework: string | null; homeworkDue: string | null } | null;

/**
 * The record a teacher completes after a group lesson: topics and homework once,
 * then each student's attendance and an optional comment that only that student's parent sees.
 */
export function GroupLessonRecordForm({
  sessionId,
  students,
  existing,
  onSaved,
}: {
  sessionId: number;
  students: GroupRecordStudent[];
  existing: GroupExistingRecord;
  onSaved?: () => void;
}) {
  const [topics, setTopics] = useState(existing?.topicsCovered ?? "");
  const [homework, setHomework] = useState(existing?.homework ?? "");
  const [due, setDue] = useState(existing?.homeworkDue ?? "");
  const [rows, setRows] = useState(students.map((s) => ({ ...s, comment: s.comment ?? "" })));
  const [error, setError] = useState<string | null>(null);
  const [attMissing, setAttMissing] = useState(false);
  const [saved, setSaved] = useState(!!existing);
  const [pending, start] = useTransition();

  const setRow = (i: number, patch: Partial<(typeof rows)[number]>) => {
    setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    setSaved(false);
  };
  const allMarked = rows.every((r) => r.attendance);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!allMarked) {
      setAttMissing(true);
      return;
    }
    start(async () => {
      const r = await saveGroupLessonRecord(sessionId, {
        topicsCovered: topics,
        homework,
        homeworkDue: due,
        students: rows.map((x) => ({ sessionId: x.sessionId, attendance: x.attendance!, comment: x.comment })),
      });
      if (!r.ok) {
        setError(r.fieldErrors?.topicsCovered ?? r.error);
        return;
      }
      setSaved(true);
      toast.success(r.message);
      onSaved?.();
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className="label" htmlFor={`gtopics-${sessionId}`}>
          Topics covered <span className="text-rose-600">*</span>
        </label>
        <textarea
          id={`gtopics-${sessionId}`}
          rows={3}
          className="input resize-y"
          placeholder="e.g. Moments and equilibrium; worked examples; practical with metre rule and masses."
          value={topics}
          onChange={(e) => {
            setTopics(e.target.value);
            setError(null);
            setSaved(false);
          }}
          required
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_150px]">
        <div>
          <label className="label" htmlFor={`ghw-${sessionId}`}>
            Homework for the group <span className="font-normal text-navy-300">optional</span>
          </label>
          <input
            id={`ghw-${sessionId}`}
            className="input"
            placeholder="e.g. Worksheet 6, questions 1–8"
            value={homework}
            onChange={(e) => {
              setHomework(e.target.value);
              setSaved(false);
            }}
          />
        </div>
        <div>
          <label className="label" htmlFor={`gdue-${sessionId}`}>
            Due
          </label>
          <input
            id={`gdue-${sessionId}`}
            type="date"
            className="input"
            value={due}
            disabled={!homework}
            onChange={(e) => {
              setDue(e.target.value);
              setSaved(false);
            }}
          />
        </div>
      </div>

      <fieldset>
        <legend className="label">
          Students <span className="text-rose-600">*</span>
          <span className="ml-1 font-normal text-navy-400">attendance for each, and a comment only their parents see</span>
        </legend>
        <ul className="divide-y divide-line border border-line">
          {rows.map((r, i) => (
            <li key={r.sessionId} className={clsx("space-y-2 px-3 py-3", attMissing && !r.attendance && "bg-rose-50")}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-navy-900">{r.name}</p>
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={`${r.name}’s attendance`}>
                  {(Object.keys(ATTENDANCE_LABEL) as Att[]).map((a) => (
                    <button
                      key={a}
                      type="button"
                      role="radio"
                      aria-checked={r.attendance === a}
                      onClick={() => setRow(i, { attendance: a })}
                      className={clsx(
                        "border px-2.5 py-1 text-xs font-medium transition",
                        r.attendance === a ? "border-navy-800 bg-navy-800 text-white" : "border-line bg-white text-navy-600 hover:border-navy-200",
                      )}
                    >
                      {ATTENDANCE_LABEL[a]}
                    </button>
                  ))}
                </div>
              </div>
              <input
                className="input"
                aria-label={`Comment for ${r.name}`}
                placeholder={`Comment on ${r.name.split(" ")[0]}’s work (optional)`}
                value={r.comment}
                onChange={(e) => setRow(i, { comment: e.target.value })}
                maxLength={1000}
              />
            </li>
          ))}
        </ul>
        {attMissing && !allMarked && <p className="mt-1 text-xs text-rose-600">Confirm every student’s attendance.</p>}
      </fieldset>

      {error && <p className="text-xs text-rose-600">{error}</p>}
      <div className="flex items-center justify-end gap-3">
        {saved && !pending && (
          <span className="flex items-center gap-1 text-xs text-emerald-700">
            <Check className="h-3.5 w-3.5" /> Saved
          </span>
        )}
        <button type="submit" className="btn-primary min-w-[170px]" disabled={pending}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : existing ? "Update group record" : "Save group record"}
        </button>
      </div>
    </form>
  );
}
