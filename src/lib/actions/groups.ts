"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { assertRole } from "@/lib/auth";
import { clearFutureSessions } from "@/lib/sessions";
import { findGroupSlotConflicts, generateForGroup, generateForGroupSlot, type GroupConflict } from "@/lib/groups";
import { TZ, dateKey, isHHMM } from "@/lib/schedule";
import { parseMeetingLink } from "@/lib/meeting";

type Result<T = undefined> =
  | { ok: true; data?: T; message?: string }
  | { ok: false; error: string; conflicts?: GroupConflict[]; fieldErrors?: Record<string, string>; confirm?: string };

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
 * Adds a student. Their lessons for the group's weekly times are scheduled straight away.
 * If the student already has 1:1 lessons in this subject with this teacher, those become group lessons.
 */
export async function addGroupMember(groupId: number, studentId: string, moveOneToOne = false): Promise<Result> {
  await assertRole("admin");
  const group = await prisma.teachingGroup.findUnique({ where: { id: groupId } });
  if (!group) return { ok: false, error: "Group not found." };
  if (group.status !== "ACTIVE") return { ok: false, error: "Reopen the group before adding students." };
  const student = await prisma.student.findUnique({ where: { id: studentId }, include: { user: true } });
  if (!student || !student.user.active) return { ok: false, error: "Student not found." };

  const existing = await prisma.enrollment.findUnique({ where: { teacherId_studentId_subjectId: { teacherId: group.teacherId, studentId, subjectId: group.subjectId } } });
  if (existing?.groupId === groupId && existing.status === "ACTIVE") return { ok: false, error: `${student.user.firstName} is already in this group.` };
  if (existing?.groupId && existing.groupId !== groupId && existing.status === "ACTIVE")
    return { ok: false, error: `${student.user.firstName} is already in another group for this subject with this teacher.` };

  // Moving 1:1 lessons into a group stops the 1:1 weekly times: the office confirms that first.
  if (existing && !existing.groupId && existing.status === "ACTIVE" && !moveOneToOne) {
    const slots = await prisma.sessionSlot.count({ where: { enrollmentId: existing.id, active: true } });
    if (slots)
      return {
        ok: false,
        error: "Needs confirming",
        confirm: `${student.user.firstName} already has 1:1 lessons in this subject with this teacher. Move them into the group? Their 1:1 weekly times stop and the group’s times take over. Past lessons are kept.`,
      };
  }

  const today = new Date(dateKey(new Date()));
  const enrollmentId = await prisma.$transaction(async (tx) => {
    if (existing) {
      // Their 1:1 times stop; the group's times take over.
      await tx.sessionSlot.updateMany({ where: { enrollmentId: existing.id, active: true }, data: { active: false, validUntil: today } });
      await clearFutureSessions({ enrollmentId: existing.id, groupId: null }, tx);
      await tx.enrollment.update({
        where: { id: existing.id },
        data: { groupId, status: "ACTIVE", endDate: null, curriculum: group.curriculum ?? existing.curriculum, levelId: group.levelId ?? existing.levelId },
      });
      return existing.id;
    }
    const e = await tx.enrollment.create({
      data: { teacherId: group.teacherId, studentId, subjectId: group.subjectId, curriculum: group.curriculum, levelId: group.levelId, groupId, startDate: today },
    });
    return e.id;
  });
  const n = await generateForGroup(groupId, prisma, [enrollmentId]);
  refresh(groupId);
  return { ok: true, message: `${student.user.firstName} added${n ? ` · ${n} lessons scheduled` : ""}${existing && !existing.groupId ? " · their 1:1 times were stopped" : ""}` };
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
  return { ok: true, message: `${e.student.user.firstName} removed from the group${n ? ` · ${n} upcoming lessons removed` : ""}` };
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
