import "server-only";
import type { Prisma } from "@prisma/client";
import prisma from "./prisma";
import { onePerGroupLesson } from "./groups";
import { addDaysKey, keyToUtcStart } from "./schedule";
import type { GridSession } from "@/components/schedule/WeekGrid";

const short = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName[0] ?? ""}.`;

/**
 * Sessions for one week (Mon key), shaped for <WeekGrid>.
 * `subtitle` shows the other party depending on who is looking.
 */
export async function weekSessions(
  weekKey: string,
  where: Prisma.EnrollmentWhereInput,
  viewer: "admin" | "teacher" | "student" | "parent",
  href?: (s: { id: number; enrollmentId: number }) => string,
): Promise<GridSession[]> {
  const from = keyToUtcStart(weekKey);
  const to = keyToUtcStart(addDaysKey(weekKey, 7));
  const rows = await prisma.sessionInstance.findMany({
    where: { startsAt: { gte: from, lt: to }, enrollment: where },
    include: {
      enrollment: {
        include: { subject: true, student: { include: { user: true } }, teacher: { include: { user: true } } },
      },
      group: { select: { name: true } },
    },
    orderBy: { startsAt: "asc" },
  });
  // Teachers and the office see a group lesson once (it is stored once per student).
  const size = new Map<string, number>();
  for (const s of rows) if (s.groupId) size.set(`${s.groupId}@${+s.startsAt}`, (size.get(`${s.groupId}@${+s.startsAt}`) ?? 0) + 1);
  const shown = viewer === "teacher" || viewer === "admin" ? onePerGroupLesson(rows) : rows;
  return shown.map((s) => {
    const e = s.enrollment;
    const groupLabel = s.group ? `${s.group.name} · ${size.get(`${s.groupId}@${+s.startsAt}`) ?? 1} students` : null;
    const subtitle =
      groupLabel && viewer === "teacher"
        ? groupLabel
        : groupLabel && viewer === "admin"
          ? `${groupLabel} · ${short(e.teacher.user)}`
          : groupLabel && viewer === "student"
            ? `Group · ${short(e.teacher.user)}`
            : viewer === "teacher"
        ? short(e.student.user)
        : viewer === "student"
          ? short(e.teacher.user)
          : viewer === "parent"
            ? `${e.student.user.firstName} · ${short(e.teacher.user)}`
            : `${short(e.student.user)} · ${short(e.teacher.user)}`;
    return {
      id: s.id,
      startsAt: s.startsAt,
      endsAt: s.endsAt,
      status: s.status,
      title: e.subject.name,
      subtitle,
      colorKey: e.subject.code,
      mode: s.mode,
      room: s.mode === "IN_PERSON" ? s.location : null,
      href: href?.(s),
    };
  });
}
