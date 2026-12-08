import "server-only";
import prisma from "./prisma";
import { eligibleStudents } from "./exams";

/** Subjects a teacher can set exams in, each with the students and groups they teach in it. */
export async function setupOptions(teacherId: string) {
  const [subjects, levels, groups] = await Promise.all([
    prisma.teacherSubject.findMany({ where: { teacherId }, include: { subject: true }, orderBy: { subject: { name: "asc" } } }),
    prisma.level.findMany({ orderBy: [{ curriculum: "asc" }, { sortOrder: "asc" }], select: { id: true, name: true } }),
    prisma.teachingGroup.findMany({ where: { teacherId, status: "ACTIVE" }, select: { id: true, name: true, subjectId: true } }),
  ]);
  return {
    levels,
    subjects: await Promise.all(
      subjects.map(async (s) => ({
        id: s.subjectId,
        name: s.subject.name,
        students: await eligibleStudents(teacherId, s.subjectId),
        groups: groups.filter((g) => g.subjectId === s.subjectId).map((g) => ({ id: g.id, name: g.name })),
      })),
    ),
  };
}

/** "2026-12-10T09:00" in Nairobi, for a datetime-local input. */
export const toLocalInput = (d: Date | null) =>
  d
    ? new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
        .format(d)
        .replace(" ", "T")
    : "";

export const fileInfo = (f: { id: string; name: string; mimeType: string; sizeBytes: number } | null) =>
  f ? { id: f.id, name: f.name, mimeType: f.mimeType, sizeBytes: f.sizeBytes } : null;

/** Everything needed to check or view one script. */
export async function scriptData(attemptId: number) {
  const at = await prisma.assessmentAttempt.findUnique({
    where: { id: attemptId },
    include: {
      student: { include: { user: true } },
      files: { orderBy: { position: "asc" }, include: { file: true } },
      answers: true,
      teacherApprovedBy: { select: { firstName: true, lastName: true } },
      releasedBy: { select: { firstName: true, lastName: true } },
      assessment: { include: { subject: true, teacher: { include: { user: true } }, questions: { orderBy: { position: "asc" } } } },
    },
  });
  if (!at) return null;
  const byQ = new Map(at.answers.map((a) => [a.questionId, a]));
  const letter = (i: number) => String.fromCharCode(65 + i);
  const questions = at.assessment.questions.map((q) => {
    const a = byQ.get(q.id);
    const options = Array.isArray(q.options) ? (q.options as string[]) : [];
    const correct =
      q.type === "MCQ" && q.answer
        ? `${q.answer}. ${options[q.answer.charCodeAt(0) - 65] ?? ""}`.trim()
        : q.type === "NUMERIC" && q.answer
          ? `${q.answer}${q.tolerance ? ` ± ${q.tolerance}` : ""}`
          : q.type === "SHORT" && q.answer
            ? q.answer.split("|").join(" or ")
            : null;
    const response =
      q.type === "MCQ" && a?.response
        ? `${a.response}. ${options[a.response.charCodeAt(0) - 65] ?? ""}`.trim()
        : a?.response ?? null;
    return {
      questionId: q.id,
      label: q.label,
      type: q.type,
      prompt: q.type === "MCQ" ? `${q.prompt}\n${options.map((o, i) => `${letter(i)}. ${o}`).join("\n")}` : q.prompt,
      marks: q.marks,
      correct,
      markScheme: q.markScheme,
      response,
      transcript: a?.transcript ?? null,
      autoScore: a?.autoScore ?? null,
      aiScore: a?.aiScore ?? null,
      aiReason: a?.aiReason ?? null,
      aiConfidence: a?.aiConfidence ?? null,
      finalScore: a?.finalScore ?? null,
      feedback: a?.feedback ?? null,
    };
  });
  return { at, questions };
}
