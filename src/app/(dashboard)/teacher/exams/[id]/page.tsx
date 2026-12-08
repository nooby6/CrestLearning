import Link from "next/link";
import { notFound } from "next/navigation";
import clsx from "clsx";
import { ChevronLeft } from "lucide-react";
import prisma from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { formatDate, fullName } from "@/lib/format";
import { formatTime } from "@/lib/schedule";
import { ATTEMPT_LABEL, ATTEMPT_TONE, KIND_LABEL, examWindow, handInOverdue } from "@/lib/exams";
import { aiConfigured, markInBackground, resumeStuckMarking } from "@/lib/exam-ai";
import { fileInfo, setupOptions, toLocalInput } from "@/lib/exam-queries";
import { Badge, Card, PageHeader } from "@/components/ui/primitives";
import { SetupForm } from "@/components/exams/SetupForm";
import { ExamStatusActions, PaperPanel, QuestionEditor } from "@/components/exams/ExamEditor";

export const metadata = { title: "Exam" };
export const maxDuration = 300;

export default async function TeacherExamPage({ params, searchParams }: { params: { id: string }; searchParams: { tab?: string } }) {
  const me = await requireRole("teacher");
  const id = Number(params.id);
  if (!Number.isInteger(id)) notFound();
  markInBackground(await handInOverdue({ assessmentId: id }));
  await resumeStuckMarking({ assessmentId: id });
  const a = await prisma.assessment.findUnique({
    where: { id },
    include: {
      subject: true,
      paper: true,
      markScheme: true,
      questions: { orderBy: { position: "asc" } },
      targets: { include: { student: { include: { user: true } } } },
      attempts: true,
    },
  });
  if (!a || a.teacherId !== me.id) notFound();
  const options = await setupOptions(me.id);
  const handedIn = a.attempts.filter((x) => x.status !== "IN_PROGRESS");
  const tab = searchParams.tab === "results" || searchParams.tab === "details" ? searchParams.tab : handedIn.length ? "results" : "questions";
  const w = examWindow(a);
  const locked = handedIn.length > 0;
  const max = a.questions.reduce((s, q) => s + q.marks, 0);
  const byStudent = new Map(a.attempts.map((x) => [x.studentId, x]));
  const rows = a.targets
    .map((t) => ({ student: t.student, attempt: byStudent.get(t.studentId) ?? null }))
    .sort((x, y) => fullName(x.student.user).localeCompare(fullName(y.student.user)));

  const tabs = [
    { key: "questions", label: `Questions (${a.questions.length})` },
    { key: "results", label: `Scripts (${handedIn.length}/${a.targets.length})` },
    { key: "details", label: "Details" },
  ];

  return (
    <>
      <Link href="/teacher/exams" className="mb-4 inline-flex items-center gap-1 text-sm text-navy-400 hover:text-navy-700">
        <ChevronLeft className="h-4 w-4" /> Exams & CATs
      </Link>
      <PageHeader
        eyebrow={`${KIND_LABEL[a.kind]} · ${a.subject.name}`}
        title={a.title}
        description={[
          `${max} marks`,
          a.durationMinutes ? `${a.durationMinutes} minutes` : "no time limit",
          a.answerMode === "UPLOAD" ? "students write on paper and upload it" : "answered online",
          a.opensAt ? `opens ${formatDate(a.opensAt, { weekday: "short", year: undefined })} ${formatTime(a.opensAt)}` : null,
          a.closesAt ? `closes ${formatDate(a.closesAt, { weekday: "short", year: undefined })} ${formatTime(a.closesAt)}` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
        actions={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={w === "open" ? "green" : w === "upcoming" ? "navy" : "slate"}>{{ draft: "Draft", upcoming: "Opens soon", open: "Open", closed: "Closed" }[w]}</Badge>
            <ExamStatusActions assessmentId={a.id} status={a.status} canDelete={a.status === "DRAFT" && !a.attempts.length} />
          </span>
        }
      />
      <nav className="mb-5 flex gap-1 border-b border-line" aria-label="Exam sections">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={`/teacher/exams/${a.id}?tab=${t.key}`}
            aria-current={tab === t.key ? "page" : undefined}
            className={clsx("-mb-px border-b-2 px-3 py-2 text-sm font-semibold", tab === t.key ? "border-gold-500 text-navy-900" : "border-transparent text-navy-400 hover:text-navy-700")}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "questions" && (
        <div className="space-y-6">
          <Card title="Past paper" description="Upload a question paper and mark scheme to have the questions read in for you, or type the questions below. You can do both.">
            <PaperPanel
              assessmentId={a.id}
              paper={fileInfo(a.paper)}
              markScheme={fileInfo(a.markScheme)}
              importStatus={a.importStatus}
              importError={a.importError}
              editable={a.status === "DRAFT"}
              aiReady={aiConfigured()}
            />
          </Card>
          <Card title="Questions" description={locked ? "Students have handed this in, so the questions are fixed." : "Students see the questions in this order."}>
            <QuestionEditor
              assessmentId={a.id}
              editable={!locked}
              canRemove={a.status === "DRAFT"}
              questions={a.questions.map((q) => ({
                id: q.id,
                label: q.label,
                type: q.type,
                prompt: q.prompt,
                options: Array.isArray(q.options) ? (q.options as string[]) : [],
                answer: q.answer,
                tolerance: q.tolerance,
                markScheme: q.markScheme,
                marks: q.marks,
              }))}
            />
          </Card>
        </div>
      )}

      {tab === "results" && (
        <Card bodyClassName="p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="table-head">
                <th className="px-4 py-2.5">Student</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">Handed in</th>
                <th className="px-4 py-2.5 text-right">Mark</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map(({ student, attempt }) => (
                <tr key={student.id} className="hover:bg-ivory/60">
                  <td className="px-4 py-3">
                    {attempt && attempt.status !== "IN_PROGRESS" ? (
                      <Link href={`/teacher/exams/${a.id}/scripts/${attempt.id}`} className="font-semibold text-navy-900 hover:underline">
                        {fullName(student.user)}
                      </Link>
                    ) : (
                      <span className="text-navy-800">{fullName(student.user)}</span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    {attempt ? (
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={ATTEMPT_TONE[attempt.status]}>{attempt.status === "MARKED" ? "To check" : ATTEMPT_LABEL[attempt.status]}</Badge>
                        {attempt.officeNote && attempt.status === "MARKED" && <Badge tone="amber">Sent back</Badge>}
                        {attempt.aiStatus === "FAILED" && <Badge tone="rose">AI couldn’t mark</Badge>}
                      </span>
                    ) : (
                      <span className="text-xs text-navy-400">Not started</span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-navy-600">{attempt?.submittedAt ? `${formatDate(attempt.submittedAt, { weekday: "short", year: undefined })} ${formatTime(attempt.submittedAt)}` : "—"}</td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {attempt?.score != null && attempt.status !== "MARKING" ? `${attempt.score} / ${attempt.maxScore || max}` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {tab === "details" && (
        <div className="max-w-4xl">
          <Card>
            <SetupForm
              assessmentId={a.id}
              published={a.status !== "DRAFT"}
              subjects={options.subjects}
              levels={options.levels}
              initial={{
                title: a.title,
                kind: a.kind,
                subjectId: a.subjectId,
                levelId: a.levelId,
                answerMode: a.answerMode,
                durationMinutes: a.durationMinutes ? String(a.durationMinutes) : "",
                opensAt: toLocalInput(a.opensAt),
                closesAt: toLocalInput(a.closesAt),
                instructions: a.instructions ?? "",
                studentIds: a.targets.map((t) => t.studentId),
              }}
            />
          </Card>
        </div>
      )}
    </>
  );
}
