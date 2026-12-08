import "server-only";
import type { Prisma, Weekday } from "@prisma/client";
import prisma from "./prisma";
import { HORIZON_WEEKS } from "./sessions";
import { TZ, addDaysKey, dateKey, fromMinutes, meetingRoomName, occurrences, slotsOverlap, toMinutes } from "./schedule";

/**
 * Group classes. A group lesson is stored as one SessionInstance per member (same groupId and start time),
 * so each student's timetable, attendance, lesson notes and parent reports work exactly as for a 1:1 lesson.
 * The teacher sees and records it once; changes to one copy are applied to every copy.
 */

type Tx = Prisma.TransactionClient | typeof prisma;

/** Every member's copy of the same group lesson (or just the lesson itself for a 1:1). */
export const siblingsWhere = (s: { id: number; groupId: number | null; startsAt: Date }): Prisma.SessionInstanceWhereInput =>
  s.groupId ? { groupId: s.groupId, startsAt: s.startsAt } : { id: s.id };

export async function siblingIds(s: { id: number; groupId: number | null; startsAt: Date }, db: Tx = prisma) {
  if (!s.groupId) return [s.id];
  return (await db.sessionInstance.findMany({ where: siblingsWhere(s), select: { id: true }, orderBy: { id: "asc" } })).map((x) => x.id);
}

/** Keeps the first copy of each group lesson, so a teacher's list shows it once. Order is preserved. */
export function onePerGroupLesson<T extends { groupId: number | null; startsAt: Date }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    if (!r.groupId) return true;
    const k = `${r.groupId}@${+r.startsAt}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Create missing lessons for one weekly group time, for every active member (or the given members), up to the horizon. */
export async function generateForGroupSlot(groupSlotId: number, db: Tx = prisma, onlyEnrollmentIds?: number[]) {
  const slot = await db.groupSlot.findUnique({
    where: { id: groupSlotId },
    include: { group: { include: { subject: true, members: { where: { status: "ACTIVE" }, select: { id: true } } } } },
  });
  if (!slot || !slot.active || slot.group.status !== "ACTIVE") return 0;
  const members = slot.group.members.map((m) => m.id).filter((id) => !onlyEnrollmentIds || onlyEnrollmentIds.includes(id));
  if (!members.length) return 0;
  const today = dateKey(new Date(), slot.timezone);
  const now = Date.now();
  const occ = occurrences(slot, today, addDaysKey(today, HORIZON_WEEKS * 7)).filter((o) => +o.startsAt > now);
  if (!occ.length) return 0;
  const res = await db.sessionInstance.createMany({
    data: occ.flatMap((o) =>
      members.map((enrollmentId) => ({
        enrollmentId,
        groupId: slot.groupId,
        groupSlotId: slot.id,
        startsAt: o.startsAt,
        endsAt: o.endsAt,
        meetingRoom: meetingRoomName(slot.group.subject.code),
        mode: slot.mode,
        location: slot.mode === "IN_PERSON" ? slot.room : null,
      })),
    ),
    skipDuplicates: true,
  });
  return res.count;
}

export async function generateForGroup(groupId: number, db: Tx = prisma, onlyEnrollmentIds?: number[]) {
  const slots = await db.groupSlot.findMany({ where: { groupId, active: true }, select: { id: true } });
  let n = 0;
  for (const s of slots) n += await generateForGroupSlot(s.id, db, onlyEnrollmentIds);
  return n;
}

export async function generateAllGroups() {
  const slots = await prisma.groupSlot.findMany({ where: { active: true, group: { status: "ACTIVE" } }, select: { id: true } });
  let created = 0;
  for (const s of slots) created += await generateForGroupSlot(s.id);
  return { slots: slots.length, created };
}

export type GroupConflict = { who: "teacher" | "student"; name: string; label: string };

/**
 * Weekly double-booking check for a proposed group time: the teacher and every member,
 * against their 1:1 times and their other group times.
 */
export async function findGroupSlotConflicts(opts: {
  groupId: number;
  weekday: Weekday;
  startTime: string;
  durationMinutes: number;
}): Promise<GroupConflict[]> {
  const group = await prisma.teachingGroup.findUniqueOrThrow({
    where: { id: opts.groupId },
    include: { teacher: { include: { user: true } }, members: { where: { status: "ACTIVE" }, include: { student: { include: { user: true } } } } },
  });
  const studentIds = group.members.map((m) => m.studentId);
  const names = new Map(group.members.map((m) => [m.studentId, m.student.user.firstName]));
  const current = { OR: [{ validUntil: null }, { validUntil: { gte: new Date(dateKey(new Date(), TZ)) } }] };
  const [oneToOne, groupTimes] = await Promise.all([
    prisma.sessionSlot.findMany({
      where: { active: true, weekday: opts.weekday, ...current, enrollment: { status: "ACTIVE", OR: [{ teacherId: group.teacherId }, { studentId: { in: studentIds } }] } },
      include: { enrollment: { include: { subject: true, student: { include: { user: true } }, teacher: { include: { user: true } } } } },
    }),
    prisma.groupSlot.findMany({
      where: {
        active: true,
        weekday: opts.weekday,
        groupId: { not: opts.groupId },
        ...current,
        group: { status: "ACTIVE", OR: [{ teacherId: group.teacherId }, { members: { some: { status: "ACTIVE", studentId: { in: studentIds } } } }] },
      },
      include: { group: { include: { subject: true, members: { where: { status: "ACTIVE" }, select: { studentId: true } } } } },
    }),
  ]);
  const range = (s: { startTime: string; durationMinutes: number }) => `${s.startTime}–${fromMinutes(toMinutes(s.startTime) + s.durationMinutes)}`;
  const out: GroupConflict[] = [];
  for (const s of oneToOne.filter((x) => slotsOverlap(x, opts))) {
    const e = s.enrollment;
    if (e.teacherId === group.teacherId) out.push({ who: "teacher", name: group.teacher.user.firstName, label: `${e.subject.name} with ${e.student.user.firstName}, ${range(s)}` });
    if (names.has(e.studentId)) out.push({ who: "student", name: names.get(e.studentId)!, label: `${e.subject.name} with ${e.teacher.user.firstName}, ${range(s)}` });
  }
  for (const s of groupTimes.filter((x) => slotsOverlap(x, opts))) {
    if (s.group.teacherId === group.teacherId) out.push({ who: "teacher", name: group.teacher.user.firstName, label: `${s.group.name} (group), ${range(s)}` });
    for (const m of s.group.members) if (names.has(m.studentId)) out.push({ who: "student", name: names.get(m.studentId)!, label: `${s.group.name} (group), ${range(s)}` });
  }
  return out;
}

/** Everyone in one group lesson, with what's already recorded: feeds the group lesson record form. */
export async function groupLessonRoster(s: { groupId: number; startsAt: Date }) {
  const copies = await prisma.sessionInstance.findMany({
    where: { groupId: s.groupId, startsAt: s.startsAt, status: { notIn: ["CANCELLED", "RESCHEDULED"] } },
    include: { attendances: true, progressNote: true, enrollment: { include: { student: { include: { user: true } } } } },
    orderBy: { id: "asc" },
  });
  const note = copies.find((c) => c.progressNote)?.progressNote ?? null;
  return {
    students: copies
      .map((c) => ({
        sessionId: c.id,
        studentId: c.enrollment.studentId,
        name: `${c.enrollment.student.user.firstName} ${c.enrollment.student.user.lastName}`,
        attendance: c.attendances.find((a) => a.userId === c.enrollment.studentId)?.status ?? null,
        comment: c.progressNote?.comment ?? null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    existing: note
      ? { topicsCovered: note.topicsCovered, homework: note.homework, homeworkDue: note.homeworkDue ? note.homeworkDue.toISOString().slice(0, 10) : null }
      : null,
  };
}
