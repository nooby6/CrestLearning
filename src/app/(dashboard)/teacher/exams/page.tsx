import Link from "next/link";
import { FileQuestion, Plus } from "lucide-react";
import prisma from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { KIND_LABEL, examWindow, handInOverdue } from "@/lib/exams";
import { markInBackground, resumeStuckMarking } from "@/lib/exam-ai";
import { Badge, EmptyState, PageHeader } from "@/components/ui/primitives";

export const metadata = { title: "Exams & CATs" };
export const maxDuration = 300;

const WINDOW = { draft: ["Draft", "slate"], upcoming: ["Opens soon", "navy"], open: ["Open", "green"], closed: ["Closed", "slate"] } as const;

export default async function TeacherExamsPage() {
  const me = await requireRole("teacher");
  markInBackground(await handInOverdue({ assessment: { teacherId: me.id } }));
  await resumeStuckMarking();
  const exams = await prisma.assessment.findMany({
    where: { teacherId: me.id },
    include: { subject: true, _count: { select: { targets: true, questions: true } }, attempts: { select: { status: true } } },
    orderBy: [{ updatedAt: "desc" }],
  });
  return (
    <>
      <PageHeader
        eyebrow="Teacher portal"
        title="Exams & CATs"
        description="Set questions or upload a past paper. Multiple choice and numbers mark themselves, AI marks written answers and handwritten scripts, and you check every mark before the office releases results."
        actions={
          <Link href="/teacher/exams/new" className="btn-primary">
            <Plus className="h-4 w-4" /> New exam or CAT
          </Link>
        }
      />
      {exams.length === 0 ? (
        <EmptyState icon={FileQuestion} title="No exams or CATs yet">
          Create one, type the questions or upload a past paper, then publish it to your students.
        </EmptyState>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="table-head">
                <th className="px-4 py-2.5">Title</th>
                <th className="px-3 py-2.5">When</th>
                <th className="px-3 py-2.5 text-right">Handed in</th>
                <th className="px-4 py-2.5 text-right">To check</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {exams.map((e) => {
                const w = examWindow(e);
                const handed = e.attempts.filter((a) => a.status !== "IN_PROGRESS").length;
                const toCheck = e.attempts.filter((a) => a.status === "MARKED").length;
                return (
                  <tr key={e.id} className="hover:bg-ivory/60">
                    <td className="px-4 py-3">
                      <Link href={`/teacher/exams/${e.id}`} className="font-semibold text-navy-900 hover:underline">
                        {e.title}
                      </Link>
                      <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-navy-500">
                        <Badge tone={e.kind === "EXAM" ? "navy" : "gold"}>{KIND_LABEL[e.kind]}</Badge>
                        {e.subject.name} · {e._count.questions} {e._count.questions === 1 ? "question" : "questions"} · {e.answerMode === "UPLOAD" ? "written, uploaded" : "online"}
                        <Badge tone={WINDOW[w][1]}>{WINDOW[w][0]}</Badge>
                      </p>
                    </td>
                    <td className="px-3 py-3 text-navy-600">
                      {e.opensAt ? formatDate(e.opensAt, { weekday: "short", year: undefined }) : "On publishing"}
                      {e.closesAt && <span className="block text-xs text-navy-400">closes {formatDate(e.closesAt, { weekday: "short", year: undefined })}</span>}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {handed} / {e._count.targets}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{toCheck ? <span className="font-semibold text-amber-700">{toCheck}</span> : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
