import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { formatDate, fullName } from "@/lib/format";
import { ATTEMPT_LABEL, ATTEMPT_TONE, KIND_LABEL } from "@/lib/exams";
import { scriptData } from "@/lib/exam-queries";
import { Badge, Card, PageHeader } from "@/components/ui/primitives";
import { ResultView } from "@/components/exams/ResultView";
import { ScriptFiles } from "@/components/exams/ScriptFiles";
import { ReleaseButton, SendBack } from "@/components/exams/OfficeControls";

export const metadata = { title: "Result for approval" };

export default async function AdminScriptPage({ params }: { params: { attemptId: string } }) {
  await requireRole("admin");
  const data = await scriptData(Number(params.attemptId));
  if (!data) notFound();
  const { at, questions } = data;
  const a = at.assessment;
  return (
    <>
      <Link href="/admin/exams" className="mb-4 inline-flex items-center gap-1 text-sm text-navy-400 hover:text-navy-700">
        <ChevronLeft className="h-4 w-4" /> Exams & CATs
      </Link>
      <PageHeader
        eyebrow={`${KIND_LABEL[a.kind]} · ${a.subject.name} · ${a.title}`}
        title={fullName(at.student.user)}
        description={
          at.teacherApprovedBy && at.teacherApprovedAt
            ? `Marks approved by ${fullName(at.teacherApprovedBy)} on ${formatDate(at.teacherApprovedAt, { year: undefined })}`
            : at.releasedBy && at.releasedAt
              ? `Released by ${fullName(at.releasedBy)} on ${formatDate(at.releasedAt, { year: undefined })}`
              : undefined
        }
        actions={<Badge tone={ATTEMPT_TONE[at.status]}>{ATTEMPT_LABEL[at.status]}</Badge>}
      />
      {at.status === "TEACHER_APPROVED" && (
        <div className="mb-5 flex flex-wrap items-start gap-3">
          <ReleaseButton attemptIds={[at.id]} label="Release to student and parents" />
          <SendBack attemptId={at.id} />
        </div>
      )}
      <div className="space-y-6">
        {a.answerMode === "UPLOAD" && (
          <Card title="The script">
            <ScriptFiles files={at.files.map((f) => f.file)} />
          </Card>
        )}
        <ResultView questions={questions} score={at.score} maxScore={at.maxScore} teacherComment={at.teacherComment} teacherName={fullName(a.teacher.user)} showAnswers={a.answerMode === "ONLINE"} />
      </div>
    </>
  );
}
