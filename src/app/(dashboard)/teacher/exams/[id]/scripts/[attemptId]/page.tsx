import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { formatDate, fullName } from "@/lib/format";
import { formatTime } from "@/lib/schedule";
import { ATTEMPT_LABEL, ATTEMPT_TONE, KIND_LABEL } from "@/lib/exams";
import { aiConfigured, resumeStuckMarking } from "@/lib/exam-ai";
import { scriptData } from "@/lib/exam-queries";
import { Badge, Card, PageHeader } from "@/components/ui/primitives";
import { ReviewForm } from "@/components/exams/ReviewForm";
import { ScriptFiles } from "@/components/exams/ScriptFiles";

export const metadata = { title: "Check script" };
export const maxDuration = 300;

export default async function TeacherScriptPage({ params }: { params: { id: string; attemptId: string } }) {
  const me = await requireRole("teacher");
  const attemptId = Number(params.attemptId);
  if (!Number.isInteger(attemptId)) notFound();
  await resumeStuckMarking({ assessmentId: Number(params.id) });
  const data = await scriptData(attemptId);
  if (!data || data.at.assessment.teacherId !== me.id || data.at.assessmentId !== Number(params.id)) notFound();
  const { at, questions } = data;
  const a = at.assessment;
  return (
    <>
      <Link href={`/teacher/exams/${a.id}?tab=results`} className="mb-4 inline-flex items-center gap-1 text-sm text-navy-400 hover:text-navy-700">
        <ChevronLeft className="h-4 w-4" /> {a.title}
      </Link>
      <PageHeader
        eyebrow={`${KIND_LABEL[a.kind]} · ${a.subject.name}`}
        title={fullName(at.student.user)}
        description={at.submittedAt ? `Handed in ${formatDate(at.submittedAt, { weekday: "long", year: undefined })} at ${formatTime(at.submittedAt)}` : undefined}
        actions={<Badge tone={ATTEMPT_TONE[at.status]}>{ATTEMPT_LABEL[at.status]}</Badge>}
      />
      <div className="space-y-6">
        {a.answerMode === "UPLOAD" && (
          <Card title="The script" description="What the student uploaded. What AI read from each page is shown with each question below.">
            <ScriptFiles files={at.files.map((f) => f.file)} />
          </Card>
        )}
        <ReviewForm
          key={`${at.status}-${at.aiStatus}`}
          attemptId={at.id}
          questions={questions}
          teacherComment={at.teacherComment}
          status={at.status}
          aiStatus={at.aiStatus}
          aiError={at.aiError}
          officeNote={at.officeNote}
          aiReady={aiConfigured()}
        />
      </div>
    </>
  );
}
