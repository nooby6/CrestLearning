import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ClipboardCheck } from "lucide-react";
import prisma from "@/lib/prisma";
import type { CurrentUser } from "@/lib/auth";
import { finaliseEndedSessions } from "@/lib/attendance";
import { formatDate, fullName } from "@/lib/format";
import { dateKey, dbDateKey, formatTime, formatTimeRange } from "@/lib/schedule";
import { Card, DefinitionList } from "@/components/ui/primitives";
import { StatusBadge } from "@/components/schedule/SessionRow";
import { SessionActions } from "@/components/schedule/SessionActions";
import { AttendanceEditor, type AttendanceRow } from "./AttendanceEditor";
import { JoinButton } from "./JoinButton";
import { LessonRecordForm } from "./LessonRecordForm";
import { GroupLessonRecordForm } from "./GroupLessonRecordForm";
import { groupLessonRoster } from "@/lib/groups";
import { ATTENDANCE_LABEL } from "@/lib/classroom";
import { AddToGroupLesson } from "@/app/(dashboard)/admin/groups/GroupControls";
import { sessionLink } from "@/lib/meeting";
import { ModeTag, roomOf } from "@/components/schedule/ModeTag";

const mins = (sec: number) => (sec < 60 ? "under a minute" : `${Math.round(sec / 60)} min`);

/** One session: attendance (with corrections), the lesson record, and move/cancel. */
export async function SessionDetail({
  id,
  me,
  backHref,
  backLabel,
  portal,
}: {
  id: number;
  me: CurrentUser;
  backHref: string;
  backLabel: string;
  portal: "admin" | "teacher";
}) {
  await finaliseEndedSessions({ id });
  const s = await prisma.sessionInstance.findUnique({
    where: { id },
    include: {
      progressNote: { include: { author: true } },
      attendances: true,
      rescheduledFrom: true,
      rescheduledTo: true,
      enrollment: { include: { subject: true, level: true, teacher: { include: { user: true } }, student: { include: { user: true } } } },
      group: { select: { name: true, meetingUrl: true } },
    },
  });
  if (!s) notFound();
  const roster = s.groupId ? await groupLessonRoster({ groupId: s.groupId, startsAt: s.startsAt }) : null;
  // The office can bring another student to an upcoming group lesson, for that lesson only.
  const addable =
    roster && portal === "admin" && s.status === "SCHEDULED" && +s.endsAt > Date.now()
      ? await prisma.student.findMany({
          where: { user: { active: true }, id: { notIn: roster.students.map((x) => x.studentId) } },
          include: { user: true, level: true },
          orderBy: { user: { firstName: "asc" } },
        })
      : null;
  const office = portal === "admin"; // admin pages are guarded by requireRole("admin")
  const isTeacher = !office;
  if (isTeacher && s.enrollment.teacherId !== me.id) notFound();

  const e = s.enrollment;
  const started = +s.startsAt <= Date.now();
  const takesPlace = s.status !== "CANCELLED" && s.status !== "RESCHEDULED";
  const inPerson = s.mode === "IN_PERSON";
  const room = roomOf(s);

  const row = (user: typeof e.student.user, roleLabel: string, editable: boolean): AttendanceRow => {
    const a = s.attendances.find((x) => x.userId === user.id);
    const detail = a?.firstJoinedAt
      ? inPerson
        ? `Started the lesson at ${formatTime(a.firstJoinedAt)}`
        : `Joined ${formatTime(a.firstJoinedAt)}${a.secondsPresent ? ` · in class ${mins(a.secondsPresent)}` : ""}`
      : !started
        ? "Session hasn’t started"
        : inPerson
          ? user.id === e.teacherId
            ? "Didn’t press Start lesson"
            : "In person · marked by the teacher"
          : "Did not join online";
    return {
      userId: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      avatarUrl: user.avatarUrl,
      roleLabel,
      status: a?.status ?? null,
      source: a?.source ?? null,
      detail,
      reason: a?.overrideReason ?? null,
      editable,
    };
  };

  return (
    <>
      <Link href={backHref} className="mb-4 inline-flex items-center gap-1 text-sm text-navy-400 hover:text-navy-700">
        <ArrowLeft className="h-4 w-4" /> {backLabel}
      </Link>

      <div className="card mb-6 flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div>
          <p className="eyebrow">{formatDate(s.startsAt, { weekday: "long", month: "long" })}</p>
          <h1 className="mt-1 font-display text-xl font-semibold text-navy-900">
            {e.subject.name} · {formatTimeRange(s.startsAt, s.endsAt)}
          </h1>
          <p className="mt-1 text-sm text-navy-500">
            {roster && s.group
              ? `${s.group.name} · group of ${roster.students.length} with ${fullName(e.teacher.user)}`
              : `${fullName(e.student.user)} with ${fullName(e.teacher.user)}`}
            {e.level ? ` · ${e.level.name}` : ""}
          </p>
          <ModeTag mode={s.mode} room={room} className="mt-2" />
        </div>
        <div className="flex items-center gap-3">
          <StatusBadge status={s.status} startsAt={s.startsAt} endsAt={s.endsAt} />
          {isTeacher && (
            <JoinButton sessionId={s.id} startsAt={s.startsAt.toISOString()} endsAt={s.endsAt.toISOString()} status={s.status} who="teacher"
              external={!!sessionLink(s)}
              mode={s.mode}
              room={room}
              checkedIn={s.attendances.some((a) => a.userId === me.id && a.status !== "ABSENT")}
            />
          )}
          {s.status === "SCHEDULED" && !started && (
            <SessionActions
              sessionId={s.id}
              defaultDate={dateKey(s.startsAt)}
              defaultTime={formatTime(s.startsAt)}
              durationMinutes={(+s.endsAt - +s.startsAt) / 60000}
              canSwap={office && !s.groupId}
              mode={s.mode}
              room={room}
            />
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {takesPlace && (
            <Card
              title={
                <span className="flex items-center gap-2">
                  <ClipboardCheck className="h-4 w-4 text-gold-500" /> Lesson record
                  {!s.progressNote && started && <span className="text-xs font-normal text-rose-600">· required</span>}
                </span>
              }
              description="What was covered and any homework set. Parents see this in the weekly report."
            >
              {!started ? (
                <p className="text-sm text-navy-400">You can complete the record once the lesson has started.</p>
              ) : roster ? (
                <GroupLessonRecordForm sessionId={s.id} students={roster.students} existing={roster.existing} />
              ) : (
                <>
                  <LessonRecordForm
                    sessionId={s.id}
                    studentName={e.student.user.firstName}
                    studentAttendance={s.attendances.find((a) => a.userId === e.studentId)?.status ?? null}
                    existing={
                      s.progressNote
                        ? {
                            topicsCovered: s.progressNote.topicsCovered,
                            homework: s.progressNote.homework,
                            homeworkDue: s.progressNote.homeworkDue ? dbDateKey(s.progressNote.homeworkDue) : null,
                          }
                        : null
                    }
                  />
                  {s.progressNote && (
                    <p className="mt-3 text-[11px] text-navy-400">
                      Recorded by {fullName(s.progressNote.author)} · {formatDate(s.progressNote.updatedAt, { year: undefined })} {formatTime(s.progressNote.updatedAt)}
                    </p>
                  )}
                </>
              )}
            </Card>
          )}

          {takesPlace && roster && (
            <Card title="Attendance" description="Students who join online are marked automatically. Confirm or correct each one in the group record." bodyClassName="px-5 py-1">
              <ul className="divide-y divide-line">
                {roster.students.map((st) => (
                  <li key={st.sessionId} className="flex items-center justify-between py-2.5 text-sm">
                    <span className="text-navy-800">{st.name}</span>
                    <span className={st.attendance === "ABSENT" ? "text-rose-700" : st.attendance ? "text-emerald-700" : "text-navy-400"}>
                      {st.attendance ? ATTENDANCE_LABEL[st.attendance] : started ? "Not recorded yet" : "—"}
                    </span>
                  </li>
                ))}
                {addable && (
                  <li className="py-3">
                    <AddToGroupLesson
                      sessionId={s.id}
                      candidates={addable.map((x) => ({ id: x.id, firstName: x.user.firstName, lastName: x.user.lastName, avatarUrl: x.user.avatarUrl, meta: x.level?.name ?? undefined }))}
                    />
                  </li>
                )}
                <li className="flex items-center justify-between py-2.5 text-sm">
                  <span className="text-navy-800">{fullName(e.teacher.user)} (teacher)</span>
                  <span className="text-navy-500">
                    {(() => {
                      const a = s.attendances.find((x) => x.userId === e.teacherId);
                      return a ? ATTENDANCE_LABEL[a.status] : started ? "Not joined" : "—";
                    })()}
                  </span>
                </li>
              </ul>
            </Card>
          )}

          {takesPlace && !roster && (
            <Card title="Attendance" description={
                inPerson
                  ? "In person: the teacher is marked present on pressing Start lesson, and marks the student in the lesson record."
                  : "Captured automatically from the online class. Correct it if something went wrong."
              } bodyClassName="px-5 py-1">
              <AttendanceEditor
                sessionId={s.id}
                canEdit={started}
                rows={[row(e.student.user, "Student", true), row(e.teacher.user, "Teacher", office)]}
              />
            </Card>
          )}

          {!takesPlace && (
            <Card title={s.status === "CANCELLED" ? "Cancelled" : "Moved"}>
              <p className="text-sm text-navy-600">
                {s.status === "CANCELLED"
                  ? s.cancelReason ?? "This session was cancelled."
                  : s.rescheduledTo
                    ? `Moved to ${formatDate(s.rescheduledTo.startsAt, { weekday: "long", year: undefined })} at ${formatTime(s.rescheduledTo.startsAt)}.`
                    : "This session was moved."}
              </p>
            </Card>
          )}
        </div>

        <Card title="Details">
          <DefinitionList
            items={[
              ...(roster && s.group
                ? [{ label: "Group", value: `${s.group.name} (${roster.students.length})` }]
                : [{ label: "Student", value: fullName(e.student.user) }]),
              { label: "Teacher", value: fullName(e.teacher.user) },
              { label: "Subject", value: e.subject.name },
              { label: "Level", value: e.level?.name ?? "—" },
              ...(s.rescheduledFrom
                ? [{ label: "Originally", value: `${formatDate(s.rescheduledFrom.startsAt, { weekday: "short", year: undefined })} ${formatTime(s.rescheduledFrom.startsAt)}` }]
                : []),
            ]}
          />
        </Card>
      </div>
    </>
  );
}
