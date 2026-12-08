import "server-only";
import type { AssessmentQuestion, AttemptStatus, Prisma, QuestionType } from "@prisma/client";
import prisma from "./prisma";
import type { CurrentUser } from "./auth";
import { hasAdminAccess } from "./roles";

/**
 * Exams and CATs. A teacher sets questions (typed in, or read from an uploaded past paper and mark scheme),
 * students answer online or upload their written script, objective questions mark themselves, written
 * answers and scripts are marked by AI against the mark scheme, then the teacher checks every mark and
 * the office approves before anything reaches students and parents.
 */

export const KIND_LABEL = { EXAM: "Exam", CAT: "CAT" } as const;
export const QUESTION_TYPE_LABEL: Record<QuestionType, string> = {
  MCQ: "Multiple choice",
  NUMERIC: "Numerical answer",
  SHORT: "Short answer",
  LONG: "Written answer",
};

/** Status as each audience should read it. */
export const ATTEMPT_LABEL: Record<AttemptStatus, string> = {
  IN_PROGRESS: "Sitting it",
  SUBMITTED: "Handed in",
  MARKING: "Being marked",
  MARKED: "Ready for the teacher",
  TEACHER_APPROVED: "Waiting for the office",
  RELEASED: "Results released",
};
export const ATTEMPT_TONE: Record<AttemptStatus, "slate" | "amber" | "gold" | "green" | "rose" | "navy"> = {
  IN_PROGRESS: "slate",
  SUBMITTED: "navy",
  MARKING: "navy",
  MARKED: "amber",
  TEACHER_APPROVED: "gold",
  RELEASED: "green",
};

/** Grace after the clock runs out, for a slow connection while handing in. */
export const SUBMIT_GRACE_MS = 2 * 60_000;

export const optionLetter = (i: number) => String.fromCharCode(65 + i);

/* ------------------------------------------------------------------ access */

export async function canManageAssessment(user: CurrentUser, assessmentId: number) {
  if (hasAdminAccess(user)) return true;
  const a = await prisma.assessment.findUnique({ where: { id: assessmentId }, select: { teacherId: true } });
  return !!a && a.teacherId === user.id;
}

/** Who may open an exam paper, mark scheme or answer script. */
export async function canOpenExamFile(user: CurrentUser, fileId: string, purpose: string): Promise<boolean> {
  if (hasAdminAccess(user)) return true;
  if (purpose === "exam") {
    const uses = await prisma.assessment.findMany({
      where: { OR: [{ paperFileId: fileId }, { markSchemeFileId: fileId }] },
      select: { teacherId: true, paperFileId: true, status: true, opensAt: true, targets: { where: { studentId: user.id }, select: { studentId: true } } },
    });
    for (const a of uses) {
      if (a.teacherId === user.id) return true;
      // Students see the question paper (never the mark scheme) once the exam has opened.
      if (a.paperFileId === fileId && a.targets.length && a.status !== "DRAFT" && (!a.opensAt || +a.opensAt <= Date.now())) return true;
    }
    return false;
  }
  if (purpose === "script") {
    const links = await prisma.attemptFile.findMany({
      where: { fileId },
      select: { attempt: { select: { studentId: true, status: true, assessment: { select: { teacherId: true } } } } },
    });
    for (const l of links) {
      if (l.attempt.studentId === user.id || l.attempt.assessment.teacherId === user.id) return true;
      if (user.role === "PARENT" && l.attempt.status === "RELEASED") {
        const guardian = await prisma.parentStudent.findFirst({ where: { parentId: user.id, studentId: l.attempt.studentId } });
        if (guardian) return true;
      }
    }
  }
  return false;
}

/* ------------------------------------------------------------------ automatic marking */

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[“”"'‘’`]/g, "")
    .replace(/[.,;:!?]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** The first number in what a student wrote: "9.81", "9,81", "1 200", "1,200", "-3", "2.5e3", "3/4", "½", "= 9.8 m/s²". */
export function parseNumber(raw: string): number | null {
  const s = raw.replace(/−/g, "-").trim();
  if (/^[½¼¾]/.test(s)) return { "½": 0.5, "¼": 0.25, "¾": 0.75 }[s[0]]!;
  const frac = s.match(/-?\d+\s*\/\s*\d+/);
  const num = s.match(/-?\d{1,3}(?:[ ,]\d{3})+(?:\.\d+)?|-?\d+(?:[.,]\d+)?(?:[eE][+-]?\d+)?|-?\.\d+/);
  if (frac && (!num || frac.index! <= num.index!)) {
    const [a, b] = frac[0].split("/").map((x) => Number(x.trim()));
    return b ? a / b : null;
  }
  if (!num) return null;
  const t = num[0];
  const n = /[ ,]\d{3}/.test(t) && !/^-?\d+,\d{1,2}$/.test(t) ? Number(t.replace(/[ ,]/g, "")) : Number(t.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/**
 * Marks multiple choice, numerical and short answers. Written answers return null (AI or the teacher marks them).
 * All-or-nothing: these question types carry their full marks or none.
 */
export function autoMark(q: Pick<AssessmentQuestion, "type" | "answer" | "tolerance" | "marks">, response: string | null | undefined): number | null {
  if (q.type === "LONG" || !q.answer) return null;
  const r = (response ?? "").trim();
  if (!r) return 0;
  if (q.type === "MCQ") {
    const letter = r.match(/^\(?([A-Za-z])\)?(?:[.)\s]|$)/)?.[1]?.toUpperCase();
    return letter === q.answer.trim().toUpperCase() ? q.marks : 0;
  }
  if (q.type === "NUMERIC") {
    const want = parseNumber(q.answer);
    const got = parseNumber(r);
    if (want === null || got === null) return 0;
    const tol = q.tolerance ?? Math.max(1e-9, Math.abs(want) * 1e-9);
    return Math.abs(got - want) <= tol + 1e-12 ? q.marks : 0;
  }
  const accepted = q.answer.split("|").map(norm).filter(Boolean);
  return accepted.includes(norm(r)) ? q.marks : 0;
}

/** The mark that counts for one answer. */
export const countedScore = (a: { finalScore: number | null; autoScore: number | null; aiScore: number | null }) => a.finalScore ?? a.autoScore ?? a.aiScore ?? null;

/** Halves allowed, nothing below 0 or above the question's marks. */
export const clampMark = (v: number, max: number) => Math.min(max, Math.max(0, Math.round(v * 2) / 2));

export async function recomputeScore(attemptId: number, db: Prisma.TransactionClient | typeof prisma = prisma) {
  const answers = await db.attemptAnswer.findMany({ where: { attemptId }, select: { finalScore: true, autoScore: true, aiScore: true } });
  const total = answers.reduce((a, x) => a + (countedScore(x) ?? 0), 0);
  await db.assessmentAttempt.update({ where: { id: attemptId }, data: { score: Math.round(total * 2) / 2 } });
  return total;
}

/** When a student who starts now must hand in: start + time allowed, but never after the closing time. */
export function deadlineFor(a: { durationMinutes: number | null; closesAt: Date | null }, startedAt: Date) {
  const byDuration = a.durationMinutes ? new Date(+startedAt + a.durationMinutes * 60_000) : null;
  if (byDuration && a.closesAt) return byDuration < a.closesAt ? byDuration : a.closesAt;
  return byDuration ?? a.closesAt ?? null;
}

export type ExamWindow = "draft" | "upcoming" | "open" | "closed";
export function examWindow(a: { status: string; opensAt: Date | null; closesAt: Date | null }, now = Date.now()): ExamWindow {
  if (a.status === "DRAFT") return "draft";
  if (a.status === "CLOSED") return "closed";
  if (a.opensAt && +a.opensAt > now) return "upcoming";
  if (a.closesAt && +a.closesAt <= now) return "closed";
  return "open";
}

/**
 * Hands in a script: marks what can be marked automatically, then either it is fully marked (online, objective
 * questions only) or it waits for AI marking. Safe to call twice.
 */
export async function handIn(attemptId: number) {
  const attempt = await prisma.assessmentAttempt.findUnique({
    where: { id: attemptId },
    include: { assessment: { include: { questions: true } }, answers: true, files: { select: { id: true } } },
  });
  if (!attempt || attempt.status !== "IN_PROGRESS") return attempt?.status ?? null;
  const qs = attempt.assessment.questions;
  const upload = attempt.assessment.answerMode === "UPLOAD";
  const byQ = new Map(attempt.answers.map((a) => [a.questionId, a]));
  const needsAi = upload ? attempt.files.length > 0 : qs.some((q) => q.type === "LONG" && (byQ.get(q.id)?.response ?? "").trim());
  await prisma.$transaction(async (tx) => {
    for (const q of qs) {
      const existing = byQ.get(q.id);
      const auto = upload ? null : autoMark(q, existing?.response);
      // A written answer left blank scores 0 without needing AI.
      const blankLong = !upload && q.type === "LONG" && !(existing?.response ?? "").trim() ? 0 : null;
      await tx.attemptAnswer.upsert({
        where: { attemptId_questionId: { attemptId, questionId: q.id } },
        create: { attemptId, questionId: q.id, response: null, autoScore: auto ?? blankLong },
        update: { autoScore: auto ?? blankLong },
      });
    }
    await tx.assessmentAttempt.update({
      where: { id: attemptId },
      data: {
        status: needsAi ? "MARKING" : "MARKED",
        submittedAt: new Date(),
        maxScore: qs.reduce((a, q) => a + q.marks, 0),
        aiStatus: needsAi ? "QUEUED" : "NONE",
        aiError: null,
      },
    });
    await recomputeScore(attemptId, tx);
  });
  return needsAi ? "MARKING" : "MARKED";
}

/** Scripts still open after their time ran out are handed in as they stand (called when exam pages load). */
export async function handInOverdue(where: Prisma.AssessmentAttemptWhereInput = {}) {
  const overdue = await prisma.assessmentAttempt.findMany({
    where: { ...where, status: "IN_PROGRESS", deadlineAt: { lt: new Date(Date.now() - SUBMIT_GRACE_MS) } },
    select: { id: true },
    take: 50,
  });
  const marking: number[] = [];
  for (const a of overdue) if ((await handIn(a.id)) === "MARKING") marking.push(a.id);
  return marking;
}

/** Students a teacher may set work for in a subject: their active students in it (1:1 or in a group). */
export async function eligibleStudents(teacherId: string, subjectId: number) {
  const rows = await prisma.enrollment.findMany({
    where: { teacherId, subjectId, status: "ACTIVE", student: { user: { active: true } } },
    include: { student: { include: { user: true, level: true } }, group: { select: { id: true, name: true } } },
    orderBy: { student: { user: { firstName: "asc" } } },
  });
  // A student may have 1:1 lessons and group places in the subject: list them once, with all their groups.
  const byStudent = new Map<string, (typeof rows)[number][]>();
  for (const e of rows) byStudent.set(e.studentId, [...(byStudent.get(e.studentId) ?? []), e]);
  return Array.from(byStudent.values()).map((list) => {
    const e = list[0];
    const groups = list.filter((x) => x.group).map((x) => x.group!);
    return {
      id: e.studentId,
      firstName: e.student.user.firstName,
      lastName: e.student.user.lastName,
      avatarUrl: e.student.user.avatarUrl,
      meta: [e.student.level?.name, ...groups.map((g) => g.name)].filter(Boolean).join(" · ") || undefined,
      groupIds: groups.map((g) => g.id),
    };
  });
}
