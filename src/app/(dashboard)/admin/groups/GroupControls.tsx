"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "react-toastify";
import { Loader2, Plus, Trash2, UserMinus } from "lucide-react";
import { addGroupMember, addGroupOneOff, addGroupSlot, addStudentToGroupLesson, createGroup, removeGroupMember, removeGroupSlot, setGroupStatus, updateGroup, type GroupInputT } from "@/lib/actions/groups";
import { ConflictList, ModePicker, SlotFields, emptySlot, type SlotDraft } from "@/components/schedule/SlotFields";
import { CheckList } from "@/components/ui/CheckList";
import { PersonPicker, type PickerOption } from "@/components/ui/PersonPicker";
import { ModeTag } from "@/components/schedule/ModeTag";
import { formatSlot } from "@/lib/schedule";
import type { Conflict } from "@/lib/sessions";

export type TeacherOption = { id: string; name: string; subjectIds: number[] };
export type GroupFormValues = {
  name: string;
  teacherId: string;
  subjectId: number | null;
  curriculum: string;
  levelId: number | null;
  studentRateKes: string;
  teacherRateKes: string;
  meetingUrl: string;
};

const CURRICULA = [
  { value: "CAMBRIDGE", label: "Cambridge" },
  { value: "EDEXCEL", label: "Edexcel" },
  { value: "CBE", label: "CBE" },
  { value: "IB", label: "IB" },
];

/** Create a group, or edit its name, rates and link. Teacher and subject are fixed once students join. */
export function GroupForm({
  groupId,
  initial,
  teachers,
  subjects,
  levels,
  locked = false,
  narrow = false,
}: {
  groupId?: number;
  initial?: GroupFormValues;
  teachers: TeacherOption[];
  subjects: { id: number; name: string }[];
  levels: { id: number; curriculum: string; name: string }[];
  locked?: boolean;
  /** In a side column: one field per row. */
  narrow?: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState<GroupFormValues>(
    initial ?? { name: "", teacherId: "", subjectId: null, curriculum: "", levelId: null, studentRateKes: "", teacherRateKes: "", meetingUrl: "" },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const set = (patch: Partial<GroupFormValues>) => {
    setV((x) => ({ ...x, ...patch }));
    setErrors({});
  };
  const teacher = teachers.find((t) => t.id === v.teacherId);
  const teachable = useMemo(() => subjects.filter((s) => !teacher || teacher.subjectIds.includes(s.id)), [subjects, teacher]);
  const levelOptions = levels.filter((l) => !v.curriculum || l.curriculum === v.curriculum);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const input: GroupInputT = {
      name: v.name,
      teacherId: v.teacherId,
      subjectId: v.subjectId as number,
      curriculum: (v.curriculum || null) as GroupInputT["curriculum"],
      levelId: v.levelId,
      studentRateKes: v.studentRateKes === "" ? NaN : Number(v.studentRateKes),
      teacherRateKes: v.teacherRateKes === "" ? NaN : Number(v.teacherRateKes),
      meetingUrl: v.meetingUrl || null,
    };
    start(async () => {
      const r = groupId ? await updateGroup(groupId, input) : await createGroup(input);
      if (!r.ok) {
        setErrors(r.fieldErrors ?? {});
        toast.error(r.error);
        return;
      }
      toast.success(r.message);
      if (!groupId && r.data) router.push(`/admin/groups/${r.data.id}`);
      else router.refresh();
    });
  };

  const err = (k: string) => errors[k] && <p className="mt-1 text-xs text-rose-600">{errors[k]}</p>;

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className="label" htmlFor="g-name">
          Group name <span className="text-rose-600">*</span>
        </label>
        <input id="g-name" className="input" placeholder="e.g. IGCSE Physics, Saturday group" value={v.name} onChange={(e) => set({ name: e.target.value })} />
        {err("name")}
      </div>
      <div className={narrow ? "grid gap-4" : "grid gap-4 sm:grid-cols-2"}>
        <div>
          <label className="label" htmlFor="g-teacher">
            Teacher <span className="text-rose-600">*</span>
          </label>
          <select id="g-teacher" className="input" value={v.teacherId} disabled={locked} onChange={(e) => set({ teacherId: e.target.value, subjectId: null })}>
            <option value="">Choose a teacher</option>
            {teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          {err("teacherId")}
        </div>
        <div>
          <label className="label" htmlFor="g-subject">
            Subject <span className="text-rose-600">*</span>
          </label>
          <select
            id="g-subject"
            className="input"
            value={v.subjectId ?? ""}
            disabled={locked || !v.teacherId}
            onChange={(e) => set({ subjectId: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">{v.teacherId ? "Choose a subject" : "Choose the teacher first"}</option>
            {teachable.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          {err("subjectId")}
        </div>
        <div>
          <label className="label" htmlFor="g-curr">
            Curriculum <span className="font-normal text-navy-300">optional</span>
          </label>
          <select id="g-curr" className="input" value={v.curriculum} onChange={(e) => set({ curriculum: e.target.value, levelId: null })}>
            <option value="">Any</option>
            {CURRICULA.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="g-level">
            Level <span className="font-normal text-navy-300">optional</span>
          </label>
          <select id="g-level" className="input" value={v.levelId ?? ""} onChange={(e) => set({ levelId: e.target.value ? Number(e.target.value) : null })}>
            <option value="">Any</option>
            {levelOptions.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="g-srate">
            Each student pays per lesson (KES) <span className="text-rose-600">*</span>
          </label>
          <input id="g-srate" className="input tabular-nums" inputMode="decimal" placeholder="e.g. 800" value={v.studentRateKes} onChange={(e) => set({ studentRateKes: e.target.value.replace(/[^\d.]/g, "") })} />
          <p className="mt-1 text-xs text-navy-400">Added to each student’s monthly invoice for every group lesson held.</p>
          {err("studentRateKes")}
        </div>
        <div>
          <label className="label" htmlFor="g-trate">
            Teacher is paid per lesson (KES) <span className="text-rose-600">*</span>
          </label>
          <input id="g-trate" className="input tabular-nums" inputMode="decimal" placeholder="e.g. 2,000" value={v.teacherRateKes} onChange={(e) => set({ teacherRateKes: e.target.value.replace(/[^\d.]/g, "") })} />
          <p className="mt-1 text-xs text-navy-400">A fixed amount per lesson taught, however many students attend.</p>
          {err("teacherRateKes")}
        </div>
      </div>
      <div>
        <label className="label" htmlFor="g-link">
          Online class link <span className="font-normal text-navy-300">for online lessons</span>
        </label>
        <input id="g-link" className="input" placeholder="https://meet.google.com/abc-defg-hij" value={v.meetingUrl} onChange={(e) => set({ meetingUrl: e.target.value })} />
        <p className="mt-1 text-xs text-navy-400">Everyone in the group joins through this one link. It is never shown on any page.</p>
        {err("meetingUrl")}
      </div>
      <div className="flex justify-end">
        <button type="submit" className="btn-primary min-w-[150px]" disabled={pending}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : groupId ? "Save changes" : "Create group"}
        </button>
      </div>
    </form>
  );
}

export type MemberRow = { enrollmentId: number; name: string; meta: string };

/** Who is in the group: add a student, or take one out. */
export function GroupMembers({ groupId, members, candidates, active }: { groupId: number; members: MemberRow[]; candidates: PickerOption[]; active: boolean }) {
  const [pick, setPick] = useState<string[]>([]);
  const [busy, setBusy] = useState<number | "add" | null>(null);
  const [pending, start] = useTransition();
  const add = () => {
    if (!pick[0]) return;
    setBusy("add");
    start(async () => {
      const r = await addGroupMember(groupId, pick[0]);
      setBusy(null);
      if (r.ok) {
        toast.success(r.message);
        setPick([]);
      } else if (r.error) toast.error(r.error);
    });
  };
  return (
    <div className="space-y-3">
      {members.length === 0 ? (
        <p className="border border-dashed border-line px-3 py-3 text-sm text-navy-500">No regular members yet. Add students who come every week, or just book one-off lessons.</p>
      ) : (
        <ul className="divide-y divide-line border border-line">
          {members.map((m) => (
            <li key={m.enrollmentId} className="flex items-center justify-between gap-3 px-3 py-2.5">
              <span className="min-w-0">
                <span className="block text-sm font-medium text-navy-900">{m.name}</span>
                <span className="block text-xs text-navy-400">{m.meta}</span>
              </span>
              <button
                type="button"
                disabled={pending}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-navy-400 hover:bg-rose-50 hover:text-rose-600"
                onClick={() => {
                  if (!confirm(`Take ${m.name} out of this group? Their upcoming group lessons are removed; past ones are kept. Their 1:1 lessons don’t change.`)) return;
                  setBusy(m.enrollmentId);
                  start(async () => {
                    const r = await removeGroupMember(m.enrollmentId);
                    setBusy(null);
                    r.ok ? toast.success(r.message) : toast.error(r.error);
                  });
                }}
              >
                {busy === m.enrollmentId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserMinus className="h-3.5 w-3.5" />} Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {active && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <div className="flex-1">
            <PersonPicker options={candidates} value={pick} onChange={setPick} single placeholder="Find a student to add…" emptyText="No other students match" />
          </div>
          <button type="button" className="btn-primary shrink-0" disabled={!pick[0] || pending} onClick={add}>
            {busy === "add" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add student
          </button>
        </div>
      )}
    </div>
  );
}

export type GroupSlotRow = { id: number; weekday: SlotDraft["weekday"]; startTime: string; durationMinutes: number; mode: "ONLINE" | "IN_PERSON"; room: string | null };

/** The group's weekly times. Each one schedules a lesson for every student in the group. */
export function GroupSlots({ groupId, slots, active }: { groupId: number; slots: GroupSlotRow[]; active: boolean }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<SlotDraft>(emptySlot());
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [busy, setBusy] = useState<number | "add" | null>(null);
  const [pending, start] = useTransition();
  const add = (force: boolean) => {
    setBusy("add");
    start(async () => {
      const r = await addGroupSlot(groupId, draft, force);
      setBusy(null);
      if (r.ok) {
        toast.success(r.message);
        setAdding(false);
        setConflicts([]);
        setDraft(emptySlot());
      } else if (r.conflicts?.length) setConflicts(r.conflicts);
      else toast.error(r.error);
    });
  };
  return (
    <div className="space-y-3">
      {slots.length === 0 && !adding && (
        <p className="border border-dashed border-line px-3 py-3 text-sm text-navy-500">No weekly time. That’s fine if the group only meets for one-off lessons.</p>
      )}
      {slots.length > 0 && (
        <ul className="divide-y divide-line border border-line">
          {slots.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
              <span className="flex flex-wrap items-center gap-3">
                <span className="text-sm font-medium tabular-nums text-navy-900">{formatSlot(s)}</span>
                <ModeTag mode={s.mode} room={s.room} />
              </span>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  if (!confirm("Remove this weekly time? Its upcoming lessons are removed for everyone in the group. Past lessons are kept.")) return;
                  setBusy(s.id);
                  start(async () => {
                    const r = await removeGroupSlot(s.id);
                    setBusy(null);
                    r.ok ? toast.success(r.message) : toast.error(r.error);
                  });
                }}
                className="p-1.5 text-navy-300 hover:bg-rose-50 hover:text-rose-600"
                aria-label="Remove weekly time"
              >
                {busy === s.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      {active &&
        (adding ? (
          <div className="space-y-3 border border-gold-300 bg-gold-50/40 p-3">
            <SlotFields
              value={draft}
              onChange={(v) => {
                setDraft(v);
                setConflicts([]);
              }}
            />
            {conflicts.length > 0 && <ConflictList conflicts={conflicts} />}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setAdding(false)}>
                Cancel
              </button>
              {conflicts.length > 0 && (
                <button type="button" className="btn-ghost" disabled={pending} onClick={() => add(true)}>
                  Add anyway
                </button>
              )}
              <button type="button" className="btn-primary" disabled={pending} onClick={() => add(false)}>
                {busy === "add" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Add weekly time"}
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="btn-ghost" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" /> Add a weekly time
          </button>
        ))}
    </div>
  );
}

export function GroupStatusControls({ groupId, status }: { groupId: number; status: "ACTIVE" | "PAUSED" | "ENDED" }) {
  const [pending, start] = useTransition();
  const run = (to: "ACTIVE" | "PAUSED" | "ENDED", ask?: string) => {
    if (ask && !confirm(ask)) return;
    start(async () => {
      const r = await setGroupStatus(groupId, to);
      r.ok ? toast.success(r.message) : toast.error(r.error);
    });
  };
  return (
    <div className="flex flex-wrap gap-2">
      {status !== "ACTIVE" && (
        <button type="button" className="btn-primary" disabled={pending} onClick={() => run("ACTIVE")}>
          Reopen group
        </button>
      )}
      {status === "ACTIVE" && (
        <button type="button" className="btn-ghost" disabled={pending} onClick={() => run("PAUSED", "Pause this group? Its upcoming lessons are removed until you reopen it.")}>
          Pause group
        </button>
      )}
      {status !== "ENDED" && (
        <button
          type="button"
          className="btn-ghost text-rose-700"
          disabled={pending}
          onClick={() => run("ENDED", "Close this group? Every student leaves it and upcoming lessons are removed. Past lessons, records and payments are kept.")}
        >
          Close group
        </button>
      )}
      {pending && <Loader2 className="h-4 w-4 animate-spin self-center text-navy-400" />}
    </div>
  );
}

/** A single group lesson on one date: a practical, a lab session or a group activity. */
export function GroupOneOff({
  groupId,
  members,
  others,
}: {
  groupId: number;
  members: { id: string; name: string }[];
  others: PickerOption[];
}) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("14:00");
  const [duration, setDuration] = useState(90);
  const [mode, setMode] = useState<{ mode: "ONLINE" | "IN_PERSON"; room: string }>({ mode: "IN_PERSON", room: "Lab" });
  const [who, setWho] = useState<string[]>(members.map((m) => m.id));
  const [extra, setExtra] = useState<string[]>([]);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [pending, start] = useTransition();
  const book = (force: boolean) =>
    start(async () => {
      const r = await addGroupOneOff(groupId, { date, startTime: time, durationMinutes: duration, mode: mode.mode, room: mode.room, studentIds: [...who, ...extra] }, force);
      if (r.ok) {
        toast.success(r.message);
        setOpen(false);
        setConflicts([]);
        setExtra([]);
      } else if (r.conflicts?.length) setConflicts(r.conflicts);
      else toast.error(r.error);
    });
  if (!open)
    return (
      <button type="button" className="btn-ghost" onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" /> Book a one-off group lesson
      </button>
    );
  return (
    <div className="space-y-4 border border-gold-300 bg-gold-50/40 p-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block">
          <span className="label">Date</span>
          <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="block">
          <span className="label">Starts</span>
          <input type="time" className="input" value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
        <label className="block">
          <span className="label">Length</span>
          <select className="input" value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
            {[45, 60, 90, 120, 180, 240].map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} min` : `${m / 60} h`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ModePicker mode={mode.mode} room={mode.room} onChange={setMode} />
      {members.length > 0 && (
        <div>
          <p className="label">Group members coming</p>
          <CheckList options={members.map((m) => ({ id: m.id, label: m.name }))} value={who} onChange={setWho} />
        </div>
      )}
      <div>
        <p className="label">Also bring, for this lesson only</p>
        <PersonPicker options={others} value={extra} onChange={setExtra} placeholder="Find other students…" emptyText="No other students match" />
      </div>
      {conflicts.length > 0 && <ConflictList conflicts={conflicts} />}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
        {conflicts.length > 0 && (
          <button type="button" className="btn-ghost" disabled={pending} onClick={() => book(true)}>
            Book anyway
          </button>
        )}
        <button type="button" className="btn-primary" disabled={pending || !date || who.length + extra.length === 0} onClick={() => book(false)}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Book lesson"}
        </button>
      </div>
    </div>
  );
}

/** On a group lesson's page: bring one more student to this lesson only. */
export function AddToGroupLesson({ sessionId, candidates }: { sessionId: number; candidates: PickerOption[] }) {
  const [pick, setPick] = useState<string[]>([]);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
      <div className="flex-1">
        <PersonPicker options={candidates} value={pick} onChange={setPick} single placeholder="Find a student…" emptyText="No other students match" />
      </div>
      <button
        type="button"
        className="btn-primary shrink-0"
        disabled={!pick[0] || pending}
        onClick={() =>
          start(async () => {
            const r = await addStudentToGroupLesson(sessionId, pick[0]);
            if (r.ok) {
              toast.success(r.message);
              setPick([]);
            } else toast.error(r.error);
          })
        }
      >
        {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add to this lesson
      </button>
    </div>
  );
}
