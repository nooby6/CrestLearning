import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import prisma from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { formatDate, formatMoney, fullName } from "@/lib/format";
import { formatTimeRange } from "@/lib/schedule";
import { onePerGroupLesson } from "@/lib/groups";
import { Badge, Card, PageHeader } from "@/components/ui/primitives";
import { ModeTag } from "@/components/schedule/ModeTag";
import { GroupForm, GroupMembers, GroupOneOff, GroupSlots, GroupStatusControls } from "../GroupControls";
import { groupFormData } from "../data";

export const metadata = { title: "Group class" };

export default async function GroupPage({ params }: { params: { id: string } }) {
  await requireRole("admin");
  const id = Number(params.id);
  if (!Number.isInteger(id)) notFound();
  const [g, data] = await Promise.all([
    prisma.teachingGroup.findUnique({
      where: { id },
      include: {
        subject: true,
        level: true,
        teacher: { include: { user: true } },
        members: { where: { status: "ACTIVE" }, include: { student: { include: { user: true, level: true } } }, orderBy: { student: { user: { firstName: "asc" } } } },
        slots: { where: { active: true }, orderBy: [{ weekday: "asc" }, { startTime: "asc" }] },
        sessions: { where: { startsAt: { gt: new Date() }, status: "SCHEDULED" }, orderBy: { startsAt: "asc" }, take: 60 },
      },
    }),
    groupFormData(),
  ]);
  if (!g) notFound();
  const memberIds = new Set(g.members.map((m) => m.studentId));
  const students = await prisma.student.findMany({
    where: { user: { active: true }, id: { notIn: Array.from(memberIds) } },
    include: { user: true, level: true },
    orderBy: { user: { firstName: "asc" } },
  });
  const upcoming = onePerGroupLesson(g.sessions).slice(0, 6);
  const count = (s: { startsAt: Date }) => g.sessions.filter((x) => +x.startsAt === +s.startsAt).length;
  const active = g.status === "ACTIVE";

  return (
    <>
      <Link href="/admin/groups" className="mb-4 inline-flex items-center gap-1 text-sm text-navy-400 hover:text-navy-700">
        <ChevronLeft className="h-4 w-4" /> Group classes
      </Link>
      <PageHeader
        eyebrow={`${g.subject.name}${g.level ? ` · ${g.level.name}` : ""}`}
        title={g.name}
        description={`${fullName(g.teacher.user)} · ${g.members.length} ${g.members.length === 1 ? "student" : "students"} · each pays ${formatMoney(g.studentRate)} a lesson · teacher paid ${formatMoney(g.teacherRate)} a lesson`}
        actions={g.status !== "ACTIVE" ? <Badge tone={g.status === "PAUSED" ? "amber" : "slate"}>{g.status === "PAUSED" ? "Paused" : "Closed"}</Badge> : undefined}
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Members" description="Members come to every weekly group lesson. Their own 1:1 lessons carry on as usual. To bring someone to a single lesson, use a one-off lesson or the lesson’s page.">
            <GroupMembers
              groupId={g.id}
              active={active}
              members={g.members.map((m) => ({
                enrollmentId: m.id,
                name: fullName(m.student.user),
                meta: [m.student.level?.name, m.student.school].filter(Boolean).join(" · ") || "Student",
              }))}
              candidates={students.map((s) => ({ id: s.id, firstName: s.user.firstName, lastName: s.user.lastName, avatarUrl: s.user.avatarUrl, meta: s.level?.name ?? undefined }))}
            />
          </Card>
          <Card title="Weekly times" description="Optional. Each weekly time schedules a group lesson for every member, six weeks ahead.">
            <GroupSlots
              groupId={g.id}
              active={active}
              slots={g.slots.map((s) => ({ id: s.id, weekday: s.weekday, startTime: s.startTime, durationMinutes: s.durationMinutes, mode: s.mode, room: s.room }))}
            />
          </Card>
          <Card title="One-off lessons" description="A single group lesson on one date, such as a practical or a lab session. Choose which members come and bring other students for that lesson only.">
            {active ? (
              <GroupOneOff
                groupId={g.id}
                members={g.members.map((m) => ({ id: m.studentId, name: fullName(m.student.user) }))}
                others={students.map((s) => ({ id: s.id, firstName: s.user.firstName, lastName: s.user.lastName, avatarUrl: s.user.avatarUrl, meta: s.level?.name ?? undefined }))}
              />
            ) : (
              <p className="text-sm text-navy-400">Reopen the group to book lessons.</p>
            )}
          </Card>
          <Card title="Coming up">
            {upcoming.length === 0 ? (
              <p className="text-sm text-navy-400">No group lessons coming up. Add a weekly time or book a one-off lesson.</p>
            ) : (
              <ul className="-my-2 divide-y divide-line">
                {upcoming.map((s) => (
                  <li key={s.id}>
                    <Link href={`/admin/sessions/${s.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm hover:bg-ivory/60">
                      <span className="text-navy-800">
                        {formatDate(s.startsAt, { weekday: "short", year: undefined })} · {formatTimeRange(s.startsAt, s.endsAt)}
                      </span>
                      <span className="flex items-center gap-3">
                        <ModeTag mode={s.mode} room={s.mode === "IN_PERSON" ? s.location : null} />
                        <span className="text-xs text-navy-400">{count(s)} students</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Group details">
            <GroupForm
              {...data}
              groupId={g.id}
              locked={g.members.length > 0}
              narrow
              initial={{
                name: g.name,
                teacherId: g.teacherId,
                subjectId: g.subjectId,
                curriculum: g.curriculum ?? "",
                levelId: g.levelId,
                studentRateKes: String(g.studentRate / 100),
                teacherRateKes: String(g.teacherRate / 100),
                meetingUrl: g.meetingUrl ?? "",
              }}
            />
          </Card>
          <Card title="Status">
            <GroupStatusControls groupId={g.id} status={g.status} />
          </Card>
        </div>
      </div>
    </>
  );
}
