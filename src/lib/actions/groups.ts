"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { assertRole } from "@/lib/auth";
import { clearFutureSessions } from "@/lib/sessions";
import { findGroupSlotConflicts, generateForGroup, generateForGroupSlot, type GroupConflict } from "@/lib/groups";
import { TZ, dateKey, isHHMM, meetingRoomName, zonedToUtc } from "@/lib/schedule";
import { parseMeetingLink } from "@/lib/meeting";

type Result<T = undefined> =
  | { ok: true; data?: T; message?: string }
  | { ok: false; error: string; conflicts?: GroupConflict[]; fieldErrors?: Record<string, string> };

const refresh = (groupId?: number) => {
  for (const p of ["/admin", "/teacher", "/student", "/parent"]) revalidatePath(p, "layout");
  if (groupId) revalidatePath(`/admin/groups/${groupId}`);
};

const cents = (kes: number) => Math.round(kes * 100);

const GroupInput = z.object({
  name: z.string().trim().min(2, "Name the group").max(80),
  teacherId: z.string().min(1, "Choose a teacher"),
  subjectId: z.number({ invalid_type_error: "Choose a subject" }).int(),
  curriculum: z.enum(["CAMBRIDGE", "EDEXCEL", "CBE", "IB"]).optional().nullable(),
  levelId: z.number().int().optional().nullable(),
  studentRateKes: z.number({ invalid_type_error: "Enter what each student pays" }).min(0).max(1_000_000),
  teacherRateKes: z.number({ invalid_type_error: "Enter the teacher’s rate" }).min(0).max(1_000_000),
  meetingUrl: z.string().trim().optional().nullable(),
});
export type GroupInputT = z.input<typeof GroupInput>;

function parseGroup(input: GroupInputT) {
  const p = GroupInput.safeParse(input);
  if (!p.success) {
    const fieldErrors = Object.fromEntries(p.error.issues.map((i) => [i.path.join("."), i.message]));
    return { error: p.error.issues[0]?.message ?? "Check the details.", fieldErrors } as const;
  }
  let meetingUrl: string | null = null;
  if (p.data.meetingUrl) {
    const link = parseMeetingLink(p.data.meetingUrl);
    if (!link) return { error: "Paste a Google Meet, Zoom or Teams link.", fieldErrors: { meetingUrl: "Paste a Google Meet, Zoom or Teams link." } } as const;
    meetingUrl = link.url;
  }
  const d = p.data;
  return {
    data: {
      name: d.name,
      teacherId: d.teacherId,
      subjectId: d.subjectId,
      curriculum: d.curriculum ?? null,
      levelId: d.levelId ?? null,
      studentRate: cents(d.studentRateKes),
      teacherRate: cents(d.teacherRateKes),
      meetingUrl,
    },
  } as const;
}

export async function createGroup(input: GroupInputT): Promise<Result<{ id: number }>> {
  await assertRole("admin");
  const g = parseGroup(input);
  if ("error" in g) return { ok: false, error: g.error!, fieldErrors: g.fieldErrors };
  const teaches = await prisma.teacherSubject.findUnique({ where: { teacherId_subjectId: { teacherId: g.data.teacherId, subjectId: g.data.subjectId } } });
  if (!teaches) return { ok: false, error: "That teacher doesn’t teach this subject. Add the subject to their profile first.", fieldErrors: { teacherId: "Doesn’t teach this subject" } };
  const group = await prisma.teachingGroup.create({ data: g.data });
  refresh();
  return { ok: true, data: { id: group.id }, message: "Group created · now add students and a weekly time" };
}

/** Rates and the link can change at any time; teacher and subject are fixed once students have lessons. */
export async function updateGroup(id: number, input: GroupInputT): Promise<Result> {
  await assertRole("admin");
  const g = parseGroup(input);
  if ("error" in g) return { ok: false, error: g.error!, fieldErrors: g.fieldErrors };
  const group = await prisma.teachingGroup.findUnique({ where: { id }, include: { _count: { select: { members: true } } } });
  if (!group) return { ok: false, error: "Group not found." };
  if (group._count.members && (group.teacherId !== g.data.teacherId || group.subjectId !== g.data.subjectId))
    return { ok: false, error: "The teacher and subject can’t change once students are in the group. Start a new group instead." };
  await prisma.teachingGroup.update({ where: { id }, data: g.data });
  refresh(id);
  return { ok: true, message: "Group saved" };
}

/**
 * Adds a student to the group: they get every upcoming group lesson from the group's weekly times.
 * Their own 1:1 lessons, even in the same subject with the same teacher, carry on unchanged.
 */
export async function addGroupMember(groupId: number, studentId: string): Promise<Result> {
  await assertRole("admin");
  const group = await prisma.teachingGroup.findUnique({ where: { id: groupId } });
  if (!group) return { ok: false, error: "Group not found." };
  if (group.status !== "ACTIVE") return { ok: false, error: "Reopen the group before adding students." };
  const student = await prisma.student.findUnique({ where: { id: studentId }, include: { user: true } });
  if (!student || !student.user.active) return { ok: false, error: "Student not found." };

  const place = await placeInGroup(groupId, studentId, "ACTIVE");
  if (place.alreadyMember) return { ok: false, error: `${student.user.firstName} is already in this group.` };
  const n = await generateForGroup(groupId, prisma, [place.id]);
  refresh(groupId);
  return { ok: true, message: `${student.user.firstName} added${n ? ` · ${n} group lessons scheduled` : ""}` };
}

/**
 * The student's record for this group (created if needed). A student who only joins single lessons keeps
 * a record that isn't a regular member ("ENDED"), so weekly lessons aren't scheduled for them.
 */
async function placeInGroup(groupId: number, studentId: string, as: "ACTIVE" | "GUEST") {
  const group = await prisma.teachingGroup.findUniqueOrThrow({ where: { id: groupId } });
  const existing = await prisma.enrollment.findFirst({ where: { groupId, studentId } });
  const today = new Date(dateKey(new Date()));
  if (existing) {
    if (existing.status === "ACTIVE") return { id: existing.id, alreadyMember: as === "ACTIVE" };
    if (as === "ACTIVE") await prisma.enrollment.update({ where: { id: existing.id }, data: { status: "ACTIVE", endDate: null, startDate: today } });
    return { id: existing.id, alreadyMember: false };
  }
  const student = await prisma.student.findUniqueOrThrow({ where: { id: studentId } });
  const e = await prisma.enrollment.create({
    data: {
      teacherId: group.teacherId,
      studentId,
      subjectId: group.subjectId,
      curriculum: group.curriculum ?? student.curriculum,
      levelId: group.levelId ?? student.levelId,
      groupId,
      startDate: today,
      ...(as === "GUEST" ? { status: "ENDED" as const, endDate: today } : {}),
    },
  });
  return { id: e.id, alreadyMember: false };
}

const OneOffInput = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date"),
  startTime: z.string().refine(isHHMM, "Use HH:MM"),
  durationMinutes: z.number().int().min(15).max(480),
  mode: z.enum(["ONLINE", "IN_PERSON"]).default("IN_PERSON"),
  room: z.string().trim().max(60).optional().nullable(),
  /** Who comes: the group's members, plus anyone added just for this lesson. Empty = all members. */
  studentIds: z.array(z.string()).max(60).optional(),
});
export type GroupOneOffInputT = z.input<typeof OneOffInput>;

/**
 * A single group lesson on one date (a practical, a lab session, a group activity) that doesn't repeat.
 * By default everyone in the group comes; students who aren't members can be added for this lesson only.
 */
export async function addGroupOneOff(groupId: number, input: GroupOneOffInputT, force = false): Promise<Result> {
  await assertRole("admin");
  const p = OneOffInput.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Check the date and time." };
  const group = await prisma.teachingGroup.findUnique({ where: { id: groupId }, include: { subject: true, members: { where: { status: "ACTIVE" }, select: { studentId: true } } } });
  if (!group || group.status !== "ACTIVE") return { ok: false, error: "Reopen the group before adding lessons." };
  const [y, m, d] = p.data.date.split("-").map(Number);
  const startsAt = zonedToUtc(y, m, d, p.data.startTime);
  if (+startsAt < Date.now()) return { ok: false, error: "Pick a time in the future." };
  const endsAt = new Date(+startsAt + p.data.durationMinutes * 60_000);
  const studentIds = p.data.studentIds?.length ? Array.from(new Set(p.data.studentIds)) : group.members.map((x) => x.studentId);
  if (!studentIds.length) return { ok: false, error: "Choose who comes to this lesson." };
  if (await prisma.sessionInstance.count({ where: { groupId, startsAt } })) return { ok: false, error: "This group already has a lesson at that time." };

  if (!force) {
    const clash = await prisma.sessionInstance.findMany({
      where: {
        status: "SCHEDULED",
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
        enrollment: { OR: [{ teacherId: group.teacherId }, { studentId: { in: studentIds } }] },
      },
      include: { enrollment: { include: { subject: true, student: { include: { user: true } }, teacher: { include: { user: true } } } }, group: { select: { name: true } } },
      take: 20,
    });
    if (clash.length) {
      const seen = new Set<string>();
      const conflicts = clash
        .map((c) => {
          const isTeacher = c.enrollment.teacherId === group.teacherId;
          return {
            who: isTeacher ? ("teacher" as const) : ("student" as const),
            name: isTeacher ? c.enrollment.teacher.user.firstName : c.enrollment.student.user.firstName,
            label: `${c.group ? `${c.group.name} (group)` : c.enrollment.subject.name}, ${new Intl.DateTimeFormat("en-KE", { hour: "2-digit", minute: "2-digit", timeZone: TZ }).format(c.startsAt)}`,
          };
        })
        .filter((c) => !seen.has(c.name + c.label) && seen.add(c.name + c.label));
      return { ok: false, error: "That time clashes with other lessons.", conflicts };
    }
  }

  const places: number[] = [];
  for (const sid of studentIds) places.push((await placeInGroup(groupId, sid, "GUEST")).id);
  const room = p.data.mode === "IN_PERSON" ? p.data.room?.trim() || null : null;
  await prisma.sessionInstance.createMany({
    data: places.map((enrollmentId) => ({
      enrollmentId,
      groupId,
      startsAt,
      endsAt,
      meetingRoom: meetingRoomName(group.subject.code),
      mode: p.data.mode,
      location: room,
    })),
    skipDuplicates: true,
  });
  refresh(groupId);
  return { ok: true, message: `Group lesson booked for ${places.length} ${places.length === 1 ? "student" : "students"}` };
}

/** Brings one more student to a single group lesson, without making them a member of the group. */
export async function addStudentToGroupLesson(sessionId: number, studentId: string): Promise<Result> {
  await assertRole("admin");
  const s = await prisma.sessionInstance.findUnique({ where: { id: sessionId } });
  if (!s?.groupId) return { ok: false, error: "That isn’t a group lesson." };
  if (s.status !== "SCHEDULED" || +s.endsAt < Date.now()) return { ok: false, error: "Only upcoming group lessons can take more students." };
  const student = await prisma.student.findUnique({ where: { id: studentId }, include: { user: true } });
  if (!student) return { ok: false, error: "Student not found." };
  const place = await placeInGroup(s.groupId, studentId, "GUEST");
  const already = await prisma.sessionInstance.findFirst({ where: { enrollmentId: place.id, startsAt: s.startsAt, status: { not: "CANCELLED" } } });
  if (already) return { ok: false, error: `${student.user.firstName} is already in this lesson.` };
  const group = await prisma.teachingGroup.findUniqueOrThrow({ where: { id: s.groupId }, include: { subject: true } });
  await prisma.sessionInstance.create({
    data: { enrollmentId: place.id, groupId: s.groupId, groupSlotId: s.groupSlotId, startsAt: s.startsAt, endsAt: s.endsAt, meetingRoom: meetingRoomName(group.subject.code), mode: s.mode, location: s.location },
  });
  refresh(s.groupId);
  revalidatePath(`/admin/sessions/${sessionId}`);
  return { ok: true, message: `${student.user.firstName} added to this lesson only` };
}

/** Takes a student out of the group: their upcoming group lessons go, their history stays. */
export async function removeGroupMember(enrollmentId: number): Promise<Result> {
  await assertRole("admin");
  const e = await prisma.enrollment.findUnique({ where: { id: enrollmentId }, include: { student: { include: { user: true } } } });
  if (!e?.groupId) return { ok: false, error: "That student isn’t in a group." };
  const n = await prisma.$transaction(async (tx) => {
    await tx.enrollment.update({ where: { id: enrollmentId }, data: { status: "ENDED", endDate: new Date(dateKey(new Date())) } });
    return clearFutureSessions({ enrollmentId }, tx);
  });
  refresh(e.groupId);
  return { ok: true, message: `${e.student.user.firstName} removed from the group${n ? ` · ${n} upcoming group lessons removed` : ""}. Their 1:1 lessons are unchanged.` };
}

const SlotInput = z.object({
  weekday: z.enum(["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"]),
  startTime: z.string().refine(isHHMM, "Use HH:MM"),
  durationMinutes: z.number().int().min(15).max(240),
  mode: z.enum(["ONLINE", "IN_PERSON"]).default("ONLINE"),
  room: z.string().trim().max(60).optional().nullable(),
});
export type GroupSlotInputT = z.input<typeof SlotInput>;

export async function addGroupSlot(groupId: number, input: GroupSlotInputT, force = false): Promise<Result> {
  await assertRole("admin");
  const s = SlotInput.safeParse(input);
  if (!s.success) return { ok: false, error: "Check the day, time and length." };
  const group = await prisma.teachingGroup.findUnique({ where: { id: groupId } });
  if (!group || group.status !== "ACTIVE") return { ok: false, error: "Reopen the group before adding times." };
  if (!force) {
    const conflicts = await findGroupSlotConflicts({ groupId, weekday: s.data.weekday, startTime: s.data.startTime, durationMinutes: s.data.durationMinutes });
    if (conflicts.length) return { ok: false, error: "That time clashes with an existing lesson.", conflicts };
  }
  const room = s.data.mode === "IN_PERSON" ? s.data.room?.trim() || null : null;
  const slot = await prisma.groupSlot.create({ data: { ...s.data, room, groupId, timezone: TZ, validFrom: new Date(dateKey(new Date())) } });
  const n = await generateForGroupSlot(slot.id);
  refresh(groupId);
  return { ok: true, message: `Weekly time added${n ? ` · ${n} lessons scheduled` : " · add students to schedule lessons"}` };
}

export async function removeGroupSlot(slotId: number): Promise<Result> {
  await assertRole("admin");
  const slot = await prisma.groupSlot.findUnique({ where: { id: slotId } });
  if (!slot) return { ok: false, error: "Already removed." };
  const n = await prisma.$transaction(async (tx) => {
    await tx.groupSlot.update({ where: { id: slotId }, data: { active: false, validUntil: new Date(dateKey(new Date())) } });
    return clearFutureSessions({ groupSlotId: slotId }, tx);
  });
  refresh(slot.groupId);
  return { ok: true, message: n ? `Weekly time removed · ${n} upcoming lessons removed` : "Weekly time removed" };
}

/** Pause or close a group (its upcoming lessons go), or reopen it (lessons are scheduled again). */
export async function setGroupStatus(id: number, status: "ACTIVE" | "PAUSED" | "ENDED"): Promise<Result> {
  await assertRole("admin");
  const group = await prisma.teachingGroup.findUnique({ where: { id } });
  if (!group) return { ok: false, error: "Group not found." };
  if (status === "ACTIVE") {
    await prisma.teachingGroup.update({ where: { id }, data: { status } });
    const n = await generateForGroup(id);
    refresh(id);
    return { ok: true, message: n ? `Group reopened · ${n} lessons scheduled` : "Group reopened" };
  }
  const today = new Date(dateKey(new Date()));
  const n = await prisma.$transaction(async (tx) => {
    await tx.teachingGroup.update({ where: { id }, data: { status } });
    if (status === "ENDED") {
      await tx.groupSlot.updateMany({ where: { groupId: id, active: true }, data: { active: false, validUntil: today } });
      await tx.enrollment.updateMany({ where: { groupId: id, status: "ACTIVE" }, data: { status: "ENDED", endDate: today } });
    }
    return clearFutureSessions({ groupId: id }, tx);
  });
  refresh(id);
  return { ok: true, message: `${status === "PAUSED" ? "Group paused" : "Group closed"}${n ? ` · ${n} upcoming lessons removed` : ""}` };
}
