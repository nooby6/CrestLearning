import Link from "next/link";
import { FileQuestion } from "lucide-react";
import prisma from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { formatDate, fullName } from "@/lib/format";
import { ATTEMPT_LABEL, ATTEMPT_TONE, KIND_LABEL, examWindow, handInOverdue } from "@/lib/exams";
import { aiConfigured, markInBackground, resumeStuckMarking } from "@/lib/exam-ai";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { ReleaseButton } from "@/components/exams/OfficeControls";

export const metadata = { title: "Exams & CATs" };
export const maxDuration = 300;

export default async function AdminExamsPage() {
  await requireRole("admin");
  markInBackground(await handInOverdue());
  await resumeStuckMarking();
  const [waiting, exams] = await Promise.all([
    prisma.assessmentAttempt.findMany({
      where: { status: "TEACHER_APPROVED" },
      include: { student: { include: { user: true } }, assessment: { include: { subject: true, teacher: { include: { user: true } } } }, teacherApprovedBy: true },
      orderBy: [{ assessmentId: "asc" }, { teacherApprovedAt: "asc" }],
    }),
    prisma.assessment.findMany({
      where: { status: { not: "DRAFT" } },
      include: { subject: true, teacher: { include: { user: true } }, _count: { select: { targets: true } }, attempts: { select: { status: true } } },
      orderBy: { updatedAt: "desc" },
      take: 60,
    }),
  ]);
  const byExam = new Map<number, typeof waiting>();
  for (const w of waiting) byExam.set(w.assessmentId, [...(byExam.get(w.assessmentId) ?? []), w]);

  return (
    <>
      <PageHeader
        eyebrow="Teaching"
        title="Exams & CATs"
        description="Teachers check every mark first. Results reach students and parents only when you release them here."
      />
      {!aiConfigured() && (
        <p className="mb-5 border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          AI marking is off: add ANTHROPIC_API_KEY in Vercel to read past papers and mark written answers and handwritten scripts. Until then, multiple choice and numbers mark themselves and teachers mark the rest by hand.
        </p>
      )}
      <Card title={`Waiting for your approval (${waiting.length})`} className="mb-6">
        {waiting.length === 0 ? (
          <p className="text-sm text-navy-400">Nothing waiting. Results appear here once a teacher approves them.</p>
        ) : (
          <div className="space-y-5">
            {Array.from(byExam.values()).map((rows) => {
              const a = rows[0].assessment;
              return (
                <section key={a.id}>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm">
                      <Badge tone={a.kind === "EXAM" ? "navy" : "gold"} className="mr-2">
                        {KIND_LABEL[a.kind]}
                      </Badge>
                      <span className="font-semibold text-navy-900">{a.title}</span>
                      <span className="text-navy-500"> · {a.subject.name} · {fullName(a.teacher.user)}</span>
                    </p>
                    <ReleaseButton attemptIds={rows.map((r) => r.id)} label={`Release ${rows.length} ${rows.length === 1 ? "result" : "results"}`} />
                  </div>
                  <ul className="divide-y divide-line border border-line">
                    {rows.map((r) => (
                      <li key={r.id}>
                        <Link href={`/admin/exams/scripts/${r.id}`} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm hover:bg-ivory">
                          <span className="text-navy-900">{fullName(r.student.user)}</span>
                          <span className="tabular-nums text-navy-700">
                            {r.score} / {r.maxScore} <span className="text-xs text-navy-400">({r.maxScore ? Math.round(((r.score ?? 0) / r.maxScore) * 100) : 0}%)</span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </Card>
      <Card title="All exams and CATs" bodyClassName="p-0">
        {exams.length === 0 ? (
          <div className="p-5">
            <EmptyState icon={FileQuestion} title="None published yet" />
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="table-head">
                <th className="px-4 py-2.5">Title</th>
                <th className="px-3 py-2.5">Teacher</th>
                <th className="px-3 py-2.5">Closes</th>
                <th className="px-4 py-2.5">Progress</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {exams.map((e) => {
                const count = (s: keyof typeof ATTEMPT_LABEL) => e.attempts.filter((x) => x.status === s).length;
                return (
                  <tr key={e.id}>
                    <td className="px-4 py-3">
                      <span className="font-semibold text-navy-900">{e.title}</span>
                      <p className="text-xs text-navy-500">
                        {KIND_LABEL[e.kind]} · {e.subject.name} · {examWindow(e) === "open" ? "open" : examWindow(e) === "upcoming" ? "opens soon" : "closed"}
                      </p>
                    </td>
                    <td className="px-3 py-3 text-navy-700">{fullName(e.teacher.user)}</td>
                    <td className="px-3 py-3 text-navy-600">{e.closesAt ? formatDate(e.closesAt, { year: undefined }) : "—"}</td>
                    <td className="px-4 py-3">
                      <span className="flex flex-wrap gap-1.5">
                        {(["MARKING", "MARKED", "TEACHER_APPROVED", "RELEASED"] as const)
                          .filter((s) => count(s))
                          .map((s) => (
                            <Badge key={s} tone={ATTEMPT_TONE[s]}>
                              {count(s)} {ATTEMPT_LABEL[s].toLowerCase()}
                            </Badge>
                          ))}
                        <span className="text-xs text-navy-400">
                          {e.attempts.filter((x) => x.status !== "IN_PROGRESS").length}/{e._count.targets} handed in
                        </span>
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
