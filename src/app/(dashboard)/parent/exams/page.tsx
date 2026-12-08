import Link from "next/link";
import { FileQuestion } from "lucide-react";
import prisma from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { KIND_LABEL } from "@/lib/exams";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";

export const metadata = { title: "Exams & CATs" };

export default async function ParentExamsPage() {
  const me = await requireRole("parent");
  const children = await prisma.parentStudent.findMany({ where: { parentId: me.id }, include: { student: { include: { user: true } } } });
  const results = await prisma.assessmentAttempt.findMany({
    where: { status: "RELEASED", studentId: { in: children.map((c) => c.studentId) } },
    include: { assessment: { include: { subject: true } } },
    orderBy: { releasedAt: "desc" },
  });
  return (
    <>
      <PageHeader eyebrow="Parent portal" title="Exams & CATs" description="Results appear here once the teacher has checked every mark and the Crest office has approved them." />
      {results.length === 0 ? (
        <EmptyState icon={FileQuestion} title="No results yet">
          When your child’s exam or CAT results are released, they appear here.
        </EmptyState>
      ) : (
        <div className="space-y-6">
          {children
            .filter((c) => results.some((r) => r.studentId === c.studentId))
            .map((c) => {
              const mine = results.filter((r) => r.studentId === c.studentId);
              return (
                <Card key={c.studentId} title={c.student.user.firstName} bodyClassName="p-0">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="table-head">
                        <th className="px-4 py-2.5">Exam or CAT</th>
                        <th className="px-3 py-2.5">Subject</th>
                        <th className="px-3 py-2.5">Released</th>
                        <th className="px-4 py-2.5 text-right">Result</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {mine.map((r) => (
                        <tr key={r.id} className="hover:bg-ivory/60">
                          <td className="px-4 py-3">
                            <Link href={`/parent/exams/${r.id}`} className="flex flex-wrap items-center gap-2 font-semibold text-navy-900 hover:underline">
                              <Badge tone={r.assessment.kind === "EXAM" ? "navy" : "gold"}>{KIND_LABEL[r.assessment.kind]}</Badge>
                              {r.assessment.title}
                            </Link>
                          </td>
                          <td className="px-3 py-3 text-navy-600">{r.assessment.subject.name}</td>
                          <td className="px-3 py-3 text-navy-600">{r.releasedAt ? formatDate(r.releasedAt, { year: undefined }) : "—"}</td>
                          <td className="px-4 py-3 text-right font-semibold tabular-nums text-navy-900">
                            {r.score} / {r.maxScore} <span className="text-xs font-normal text-navy-400">({r.maxScore ? Math.round(((r.score ?? 0) / r.maxScore) * 100) : 0}%)</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Card>
              );
            })}
        </div>
      )}
    </>
  );
}
