import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import prisma from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { fullName } from "@/lib/format";
import { KIND_LABEL } from "@/lib/exams";
import { scriptData } from "@/lib/exam-queries";
import { PageHeader } from "@/components/ui/primitives";
import { ResultView } from "@/components/exams/ResultView";

export const metadata = { title: "Result" };

export default async function ParentResultPage({ params }: { params: { attemptId: string } }) {
  const me = await requireRole("parent");
  const data = await scriptData(Number(params.attemptId));
  if (!data || data.at.status !== "RELEASED") notFound();
  const mine = await prisma.parentStudent.findFirst({ where: { parentId: me.id, studentId: data.at.studentId } });
  if (!mine) notFound();
  const { at, questions } = data;
  return (
    <>
      <Link href="/parent/exams" className="mb-4 inline-flex items-center gap-1 text-sm text-navy-400 hover:text-navy-700">
        <ChevronLeft className="h-4 w-4" /> Exams & CATs
      </Link>
      <PageHeader eyebrow={`${KIND_LABEL[at.assessment.kind]} · ${at.assessment.subject.name}`} title={at.assessment.title} description={`${fullName(at.student.user)} · set by ${fullName(at.assessment.teacher.user)}`} />
      <ResultView questions={questions} score={at.score} maxScore={at.maxScore} teacherComment={at.teacherComment} teacherName={fullName(at.assessment.teacher.user)} showAnswers={at.assessment.answerMode === "ONLINE"} />
    </>
  );
}
