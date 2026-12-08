import Link from "next/link";
import { FileQuestion } from "lucide-react";
import prisma from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { formatTime } from "@/lib/schedule";
import { KIND_LABEL, examWindow, handInOverdue } from "@/lib/exams";
import { markInBackground } from "@/lib/exam-ai";
import { Badge, EmptyState, PageHeader } from "@/components/ui/primitives";

export const metadata = { title: "Exams & CATs" };
export const maxDuration = 300;

export default async function StudentExamsPage() {
  const me = await requireRole("student");
  markInBackground(await handInOverdue({ studentId: me.id }));
  const exams = await prisma.assessment.findMany({
    where: { status: { not: "DRAFT" }, targets: { some: { studentId: me.id } } },
    include: { subject: true, attempts: { where: { studentId: me.id } } },
    orderBy: [{ opensAt: "desc" }, { createdAt: "desc" }],
  });
  const rows = exams.map((e) => {
    const at = e.attempts[0];
    const w = examWindow(e);
    const state: "result" | "handed" | "sitting" | "todo" | "upcoming" | "missed" = at?.status === "RELEASED" ? "result" : at && at.status !== "IN_PROGRESS" ? "handed" : at ? "sitting" : w === "open" ? "todo" : w === "upcoming" ? "upcoming" : "missed";
    return { e, at, state };
  });
  const order = { sitting: 0, todo: 1, upcoming: 2, handed: 3, result: 4, missed: 5 } as const;
  rows.sort((a, b) => order[a.state] - order[b.state]);
  const LABEL = {
    sitting: ["In progress", "amber"],
    todo: ["Ready to start", "green"],
    upcoming: ["Opens soon", "navy"],
    handed: ["Handed in · waiting for marks", "slate"],
    result: ["Results out", "gold"],
    missed: ["Closed", "slate"],
  } as const;
  return (
    <>
      <PageHeader eyebrow="Student portal" title="Exams & CATs" description="Sit your exams and CATs here, and see your marks once your teacher and the office have checked them." />
      {rows.length === 0 ? (
        <EmptyState icon={FileQuestion} title="Nothing set yet">
          When a teacher sets you an exam or a CAT, it appears here.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {rows.map(({ e, at, state }) => (
            <li key={e.id}>
              <Link href={`/student/exams/${e.id}`} className="card flex flex-wrap items-center justify-between gap-3 p-4 hover:bg-ivory/60">
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge tone={e.kind === "EXAM" ? "navy" : "gold"}>{KIND_LABEL[e.kind]}</Badge>
                    <span className="font-semibold text-navy-900">{e.title}</span>
                  </span>
                  <span className="mt-1 block text-xs text-navy-500">
                    {e.subject.name}
                    {e.durationMinutes ? ` · ${e.durationMinutes} min` : ""}
                    {e.opensAt && state === "upcoming" ? ` · opens ${formatDate(e.opensAt, { weekday: "short", year: undefined })} ${formatTime(e.opensAt)}` : ""}
                    {e.closesAt && (state === "todo" || state === "sitting") ? ` · closes ${formatDate(e.closesAt, { weekday: "short", year: undefined })} ${formatTime(e.closesAt)}` : ""}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  {state === "result" && at && (
                    <span className="font-display font-bold tabular-nums text-navy-900">
                      {at.score} / {at.maxScore}
                    </span>
                  )}
                  <Badge tone={LABEL[state][1]}>{LABEL[state][0]}</Badge>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
