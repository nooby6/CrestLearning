import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, FileText } from "lucide-react";
import prisma from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { formatDate, fullName } from "@/lib/format";
import { formatTime } from "@/lib/schedule";
import { KIND_LABEL, SUBMIT_GRACE_MS, examWindow, handIn } from "@/lib/exams";
import { markInBackground } from "@/lib/exam-ai";
import { scriptData } from "@/lib/exam-queries";
import { Card, PageHeader } from "@/components/ui/primitives";
import { SitOnline, SitUpload, StartButton } from "@/components/exams/SitExam";
import { ResultView } from "@/components/exams/ResultView";

export const metadata = { title: "Exam" };
export const maxDuration = 300;

export default async function StudentExamPage({ params }: { params: { id: string } }) {
  const me = await requireRole("student");
  const id = Number(params.id);
  if (!Number.isInteger(id)) notFound();
  const a = await prisma.assessment.findFirst({
    where: { id, status: { not: "DRAFT" }, targets: { some: { studentId: me.id } } },
    include: { subject: true, teacher: { include: { user: true } }, paper: { select: { id: true, name: true } }, questions: { orderBy: { position: "asc" } } },
  });
  if (!a) notFound();
  let at = await prisma.assessmentAttempt.findUnique({ where: { assessmentId_studentId: { assessmentId: id, studentId: me.id } }, include: { answers: true, files: { orderBy: { position: "asc" }, include: { file: true } } } });
  // Time ran out while away: hand in what was saved.
  if (at?.status === "IN_PROGRESS" && at.deadlineAt && Date.now() > +at.deadlineAt + SUBMIT_GRACE_MS) {
    if ((await handIn(at.id)) === "MARKING") markInBackground([at.id]);
    at = await prisma.assessmentAttempt.findUnique({ where: { id: at.id }, include: { answers: true, files: { orderBy: { position: "asc" }, include: { file: true } } } });
  }
  const w = examWindow(a);
  const max = a.questions.reduce((s, q) => s + q.marks, 0);
  const questions = a.questions.map((q) => ({ id: q.id, label: q.label, type: q.type, prompt: q.prompt, options: Array.isArray(q.options) ? (q.options as string[]) : [], marks: q.marks }));

  const paperLink = a.paper && (
    <a href={`/files/${a.paper.id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 border border-line bg-white px-3 py-2 text-sm font-semibold text-navy-800 hover:bg-ivory">
      <FileText className="h-4 w-4 text-gold-600" /> Open the question paper
    </a>
  );

  let body: React.ReactNode;
  if (at?.status === "RELEASED") {
    const data = await scriptData(at.id);
    body = <ResultView questions={data!.questions} score={at.score} maxScore={at.maxScore} teacherComment={at.teacherComment} teacherName={fullName(a.teacher.user)} />;
  } else if (at && at.status !== "IN_PROGRESS") {
    body = (
      <Card>
        <p className="font-display text-lg font-semibold text-navy-900">Handed in</p>
        <p className="mt-1 text-sm text-navy-600">
          {at.submittedAt ? `You handed this in on ${formatDate(at.submittedAt, { weekday: "long", year: undefined })} at ${formatTime(at.submittedAt)}. ` : ""}
          Your marks appear here once your teacher and the office have checked them.
        </p>
      </Card>
    );
  } else if (at) {
    body = (
      <div className="space-y-4">
        {paperLink}
        {a.answerMode === "ONLINE" ? (
          <SitOnline attemptId={at.id} questions={questions} initial={Object.fromEntries(at.answers.map((x) => [x.questionId, x.response ?? ""]))} deadline={at.deadlineAt?.toISOString() ?? null} />
        ) : (
          <>
            {!a.paper && (
              <Card title="Questions">
                <ol className="space-y-2 text-sm">
                  {questions.map((q) => (
                    <li key={q.id} className="whitespace-pre-line">
                      <span className="mr-2 font-bold">{q.label}</span>
                      {q.prompt} <span className="text-navy-400">[{q.marks}]</span>
                      {q.type === "MCQ" && q.options.map((o, i) => <span key={i} className="block pl-6 text-navy-600">{String.fromCharCode(65 + i)}. {o}</span>)}
                    </li>
                  ))}
                </ol>
              </Card>
            )}
            <SitUpload attemptId={at.id} initial={at.files.map((f) => ({ id: f.file.id, name: f.file.name, mimeType: f.file.mimeType, sizeBytes: f.file.sizeBytes }))} deadline={at.deadlineAt?.toISOString() ?? null} />
          </>
        )}
      </div>
    );
  } else if (w === "open") {
    body = (
      <Card>
        <div className="space-y-3 text-sm text-navy-700">
          <p>
            <span className="font-semibold text-navy-900">{a.questions.length} questions · {max} marks.</span>{" "}
            {a.durationMinutes ? `You have ${a.durationMinutes} minutes from when you start${a.closesAt ? `, and it closes ${formatDate(a.closesAt, { weekday: "long", year: undefined })} at ${formatTime(a.closesAt)}` : ""}.` : a.closesAt ? `Hand in before ${formatDate(a.closesAt, { weekday: "long", year: undefined })} at ${formatTime(a.closesAt)}.` : ""}
          </p>
          <p>
            {a.answerMode === "UPLOAD"
              ? "Write your answers on paper, then upload a PDF or clear photos of your pages before time runs out."
              : "Type your answers here. They save as you go. When time runs out, what you have written is handed in."}
          </p>
          {a.instructions && <p className="whitespace-pre-line border-l-2 border-gold-400 pl-3">{a.instructions}</p>}
          <StartButton assessmentId={a.id} label={a.durationMinutes ? "Start · the clock begins" : "Start"} />
        </div>
      </Card>
    );
  } else {
    body = (
      <Card>
        <p className="text-sm text-navy-600">
          {w === "upcoming" && a.opensAt ? `This opens on ${formatDate(a.opensAt, { weekday: "long", year: undefined })} at ${formatTime(a.opensAt)}.` : "This has closed. Speak to your teacher if you missed it."}
        </p>
      </Card>
    );
  }

  return (
    <>
      <Link href="/student/exams" className="mb-4 inline-flex items-center gap-1 text-sm text-navy-400 hover:text-navy-700">
        <ChevronLeft className="h-4 w-4" /> Exams & CATs
      </Link>
      <PageHeader eyebrow={`${KIND_LABEL[a.kind]} · ${a.subject.name}`} title={a.title} description={`Set by ${fullName(a.teacher.user)}`} />
      {body}
    </>
  );
}
