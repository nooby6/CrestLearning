"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { assertRole } from "@/lib/auth";
import { hasAdminAccess } from "@/lib/roles";
import { canManageAssessment, clampMark, countedScore, deadlineFor, eligibleStudents, examWindow, handIn, recomputeScore, SUBMIT_GRACE_MS } from "@/lib/exams";
import { ImportError, applyMarkScheme, importQuestionsFromPaper } from "@/lib/exam-import";
import { zonedToUtc } from "@/lib/schedule";

type Result<T = undefined> = { ok: true; data?: T; message?: string } | { ok: false; error: string; fieldErrors?: Record<string, string> };

const refresh = () => {
  for (const p of ["/teacher", "/admin", "/student", "/parent"]) revalidatePath(p, "layout");
};

/** "2026-12-10T09:00" in Nairobi → Date. */
const fromLocal = (v?: string | null) => {
  if (!v) return null;
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/);
  return m ? zonedToUtc(Number(m[1]), Number(m[2]), Number(m[3]), m[4]) : null;
};

async function manageable(assessmentId: number) {
  const me = await assertRole("teacher", "admin");
  if (!(await canManageAssessment(me, assessmentId))) throw new Error("Exam not found.");
  const a = await prisma.assessment.findUniqueOrThrow({ where: { id: assessmentId } });
  return { me, a };
}

const fail = (e: unknown): { ok: false; error: string } => ({ ok: false, error: e instanceof Error ? e.message : "Something went wrong." });

/* ------------------------------------------------------------------ setting an exam */

const SetupInput = z.object({
  title: z.string().trim().min(3, "Give it a title").max(120),
  kind: z.enum(["EXAM", "CAT"]),
  subjectId: z.number({ invalid_type_error: "Choose a subject" }).int(),
  levelId: z.number().int().nullable().optional(),
  answerMode: z.enum(["ONLINE", "UPLOAD"]),
  durationMinutes: z.number().int().min(5).max(600).nullable().optional(),
  opensAt: z.string().nullable().optional(),
  closesAt: z.string().nullable().optional(),
  instructions: z.string().trim().max(3000).nullable().optional(),
  studentIds: z.array(z.string()).min(1, "Choose who sits it"),
  teacherId: z.string().optional(),
});
export type SetupInputT = z.input<typeof SetupInput>;

function parseSetup(input: SetupInputT) {
  const p = SetupInput.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Check the details.", fieldErrors: Object.fromEntries(p.error.issues.map((i) => [i.path.join("."), i.message])) } as const;
  const opensAt = fromLocal(p.data.opensAt);
  const closesAt = fromLocal(p.data.closesAt);
  if (p.data.opensAt && !opensAt) return { error: "Check the opening date and time.", fieldErrors: { opensAt: "Check the date and time" } } as const;
  if (p.data.closesAt && !closesAt) return { error: "Check the closing date and time.", fieldErrors: { closesAt: "Check the date and time" } } as const;
  if (opensAt && closesAt && closesAt <= opensAt) return { error: "It must close after it opens.", fieldErrors: { closesAt: "Must be after the opening time" } } as const;
  return { data: { ...p.data, opensAt, closesAt } } as const;
}

async function checkStudents(teacherId: string, subjectId: number, studentIds: string[]) {
  const allowed = new Set((await eligibleStudents(teacherId, subjectId)).map((s) => s.id));
  return studentIds.every((id) => allowed.has(id));
}

export async function createAssessment(input: SetupInputT): Promise<Result<{ id: number }>> {
  const me = await assertRole("teacher", "admin");
  const s = parseSetup(input);
  if ("error" in s) return { ok: false, error: s.error!, fieldErrors: s.fieldErrors };
  const d = s.data;
  const teacherId = hasAdminAccess(me) && d.teacherId ? d.teacherId : me.id;
  if (!(await checkStudents(teacherId, d.subjectId, d.studentIds))) return { ok: false, error: "Choose students who take this subject with this teacher." };
  const a = await prisma.assessment.create({
    data: {
      title: d.title,
      kind: d.kind,
      teacherId,
      subjectId: d.subjectId,
      levelId: d.levelId ?? null,
      answerMode: d.answerMode,
      durationMinutes: d.durationMinutes ?? null,
      opensAt: d.opensAt,
      closesAt: d.closesAt,
      instructions: d.instructions || null,
      targets: { create: d.studentIds.map((studentId) => ({ studentId })) },
    },
  });
  refresh();
  return { ok: true, data: { id: a.id }, message: "Saved as a draft · now add the questions" };
}

export async function updateAssessment(id: number, input: SetupInputT): Promise<Result> {
  try {
    const { a } = await manageable(id);
    const s = parseSetup(input);
    if ("error" in s) return { ok: false, error: s.error!, fieldErrors: s.fieldErrors };
    const d = s.data;
    if (a.status !== "DRAFT") {
      // Once students can see it, only the closing time, time allowed and instructions may change; and students may be added.
      if (d.subjectId !== a.subjectId || d.answerMode !== a.answerMode || d.kind !== a.kind) return { ok: false, error: "The subject, type and how students answer are fixed once it’s published." };
    }
    if (!(await checkStudents(a.teacherId, d.subjectId, d.studentIds))) return { ok: false, error: "Choose students who take this subject with this teacher." };
    const started = await prisma.assessmentAttempt.findMany({ where: { assessmentId: id }, select: { studentId: true } });
    const keep = new Set([...d.studentIds, ...started.map((x) => x.studentId)]);
    await prisma.$transaction([
      prisma.assessment.update({
        where: { id },
        data: {
          title: d.title,
          kind: d.kind,
          subjectId: d.subjectId,
          levelId: d.levelId ?? null,
          answerMode: d.answerMode,
          durationMinutes: d.durationMinutes ?? null,
          opensAt: d.opensAt,
          closesAt: d.closesAt,
          instructions: d.instructions || null,
        },
      }),
      prisma.assessmentTarget.deleteMany({ where: { assessmentId: id, studentId: { notIn: Array.from(keep) } } }),
      prisma.assessmentTarget.createMany({ data: Array.from(keep).map((studentId) => ({ assessmentId: id, studentId })), skipDuplicates: true }),
    ]);
    refresh();
    return { ok: true, message: "Saved" };
  } catch (e) {
    return fail(e);
  }
}

const QuestionInput = z
  .object({
    label: z.string().trim().min(1, "Number the question").max(20),
    type: z.enum(["MCQ", "NUMERIC", "SHORT", "LONG"]),
    prompt: z.string().trim().min(2, "Write the question").max(5000),
    options: z.array(z.string().trim().max(500)).max(10).optional(),
    answer: z.string().trim().max(500).optional().nullable(),
    tolerance: z.number().min(0).nullable().optional(),
    markScheme: z.string().trim().max(5000).optional().nullable(),
    marks: z.number().int().min(1, "At least 1 mark").max(100),
  })
  .superRefine((q, ctx) => {
    if (q.type === "MCQ") {
      const opts = (q.options ?? []).filter(Boolean);
      if (opts.length < 2) ctx.addIssue({ code: "custom", path: ["options"], message: "Give at least two options" });
      if (!q.answer || !/^[A-J]$/.test(q.answer) || q.answer.charCodeAt(0) - 65 >= opts.length) ctx.addIssue({ code: "custom", path: ["answer"], message: "Choose the correct option" });
    }
    if (q.type === "NUMERIC" && (!q.answer || !Number.isFinite(Number(q.answer.replace(",", "."))))) ctx.addIssue({ code: "custom", path: ["answer"], message: "Give the correct number" });
    if (q.type === "SHORT" && !q.answer) ctx.addIssue({ code: "custom", path: ["answer"], message: "Give the accepted answer(s)" });
  });
export type QuestionInputT = z.input<typeof QuestionInput>;

export async function saveQuestion(assessmentId: number, questionId: number | null, input: QuestionInputT): Promise<Result> {
  try {
    const { a } = await manageable(assessmentId);
    if (a.status !== "DRAFT" && (await prisma.assessmentAttempt.count({ where: { assessmentId, status: { not: "IN_PROGRESS" } } })))
      return { ok: false, error: "Students have already handed this in, so the questions can’t change." };
    const p = QuestionInput.safeParse(input);
    if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Check the question.", fieldErrors: Object.fromEntries(p.error.issues.map((i) => [i.path.join("."), i.message])) };
    const q = p.data;
    const data = {
      label: q.label,
      type: q.type,
      prompt: q.prompt,
      options: q.type === "MCQ" ? (q.options ?? []).filter(Boolean) : undefined,
      answer: q.type === "LONG" ? q.answer || null : q.type === "NUMERIC" ? q.answer!.replace(",", ".") : q.answer || null,
      tolerance: q.type === "NUMERIC" ? q.tolerance ?? null : null,
      markScheme: q.markScheme || null,
      marks: q.marks,
    };
    if (questionId) {
      const existing = await prisma.assessmentQuestion.findFirst({ where: { id: questionId, assessmentId } });
      if (!existing) return { ok: false, error: "Question not found." };
      await prisma.assessmentQuestion.update({ where: { id: questionId }, data: { ...data, options: q.type === "MCQ" ? data.options : Prisma.DbNull } });
    } else {
      const position = (await prisma.assessmentQuestion.count({ where: { assessmentId } })) + 1;
      await prisma.assessmentQuestion.create({ data: { ...data, assessmentId, position } });
    }
    refresh();
    return { ok: true, message: questionId ? "Question saved" : "Question added" };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteQuestion(questionId: number): Promise<Result> {
  try {
    const q = await prisma.assessmentQuestion.findUnique({ where: { id: questionId } });
    if (!q) return { ok: false, error: "Already removed." };
    const { a } = await manageable(q.assessmentId);
    if (a.status !== "DRAFT") return { ok: false, error: "Questions can’t be removed once it’s published." };
    await prisma.$transaction(async (tx) => {
      await tx.assessmentQuestion.delete({ where: { id: questionId } });
      const rest = await tx.assessmentQuestion.findMany({ where: { assessmentId: q.assessmentId }, orderBy: { position: "asc" }, select: { id: true } });
      for (const [i, r] of rest.entries()) await tx.assessmentQuestion.update({ where: { id: r.id }, data: { position: i + 1 } });
    });
    refresh();
    return { ok: true, message: "Question removed" };
  } catch (e) {
    return fail(e);
  }
}

export async function moveQuestion(questionId: number, dir: -1 | 1): Promise<Result> {
  try {
    const q = await prisma.assessmentQuestion.findUnique({ where: { id: questionId } });
    if (!q) return { ok: false, error: "Question not found." };
    await manageable(q.assessmentId);
    const other = await prisma.assessmentQuestion.findFirst({ where: { assessmentId: q.assessmentId, position: q.position + dir } });
    if (!other) return { ok: true };
    await prisma.$transaction([
      prisma.assessmentQuestion.update({ where: { id: q.id }, data: { position: other.position } }),
      prisma.assessmentQuestion.update({ where: { id: other.id }, data: { position: q.position } }),
    ]);
    refresh();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/**
 * Attach (or clear) the question paper and mark scheme. A new question paper on a draft with no questions yet
 * is read straight away; a new mark scheme fills in answers the questions don't have yet.
 */
export async function setExamFiles(assessmentId: number, files: { paperFileId?: string | null; markSchemeFileId?: string | null }): Promise<Result> {
  try {
    const { me, a } = await manageable(assessmentId);
    for (const id of [files.paperFileId, files.markSchemeFileId]) {
      if (!id) continue;
      const f = await prisma.storedFile.findUnique({ where: { id }, select: { purpose: true, ownerId: true } });
      if (!f || f.purpose !== "exam" || (f.ownerId !== me.id && !hasAdminAccess(me))) return { ok: false, error: "That file couldn’t be attached. Upload it again." };
    }
    await prisma.assessment.update({ where: { id: assessmentId }, data: { ...files, importError: null } });
    let message = "Saved";
    try {
      const count = await prisma.assessmentQuestion.count({ where: { assessmentId } });
      if (files.paperFileId && files.paperFileId !== a.paperFileId && a.status === "DRAFT" && !count) {
        const n = await importQuestionsFromPaper(assessmentId);
        await prisma.assessment.update({ where: { id: assessmentId }, data: { importStatus: "DONE" } });
        message = `${n} ${n === 1 ? "question" : "questions"} read from the paper · check each one`;
      } else if (files.markSchemeFileId && files.markSchemeFileId !== a.markSchemeFileId && count) {
        const n = await applyMarkScheme(assessmentId);
        message = n ? `Answers filled in for ${n} ${n === 1 ? "question" : "questions"} from the mark scheme · check each one` : "Mark scheme saved. No answers could be matched to the question numbers, so add them yourself.";
      }
    } catch (e) {
      const why = e instanceof ImportError ? e.message : "That PDF couldn’t be read. Type the questions in instead.";
      await prisma.assessment.update({ where: { id: assessmentId }, data: { importStatus: "FAILED", importError: why } });
      refresh();
      return { ok: false, error: why };
    }
    refresh();
    return { ok: true, message };
  } catch (e) {
    return fail(e);
  }
}

/** Reads the uploaded question paper again (adding its questions after any already there). */
export async function readQuestionsFromPaper(assessmentId: number): Promise<Result> {
  try {
    const { a } = await manageable(assessmentId);
    if (!a.paperFileId) return { ok: false, error: "Upload the question paper first." };
    if (a.status !== "DRAFT") return { ok: false, error: "Questions can only be read in while it’s a draft." };
    try {
      const n = await importQuestionsFromPaper(assessmentId);
      await prisma.assessment.update({ where: { id: assessmentId }, data: { importStatus: "DONE", importError: null } });
      refresh();
      return { ok: true, message: `${n} ${n === 1 ? "question" : "questions"} read from the paper · check each one` };
    } catch (e) {
      const why = e instanceof ImportError ? e.message : "That PDF couldn’t be read. Type the questions in instead.";
      await prisma.assessment.update({ where: { id: assessmentId }, data: { importStatus: "FAILED", importError: why } });
      refresh();
      return { ok: false, error: why };
    }
  } catch (e) {
    return fail(e);
  }
}

export async function publishAssessment(id: number): Promise<Result> {
  try {
    const { a } = await manageable(id);
    if (a.status !== "DRAFT") return { ok: false, error: "Already published." };
    const [questions, targets] = await Promise.all([
      prisma.assessmentQuestion.findMany({ where: { assessmentId: id } }),
      prisma.assessmentTarget.count({ where: { assessmentId: id } }),
    ]);
    if (!questions.length) return { ok: false, error: "Add at least one question first." };
    if (!targets) return { ok: false, error: "Choose who sits it first." };
    const unchecked = questions.find((q) => q.type !== "LONG" && !q.answer);
    if (unchecked) return { ok: false, error: `Question ${unchecked.label} has no correct answer to check against. Add it, or make it a written answer you mark yourself.` };
    if (a.closesAt && +a.closesAt <= Date.now()) return { ok: false, error: "The closing time has passed. Change it first." };
    await prisma.assessment.update({ where: { id }, data: { status: "PUBLISHED" } });
    refresh();
    return { ok: true, message: a.opensAt && +a.opensAt > Date.now() ? "Published · students can start it when it opens" : "Published · students can start it now" };
  } catch (e) {
    return fail(e);
  }
}

/** Stops anyone else starting; scripts still being written are handed in as they stand. */
export async function closeAssessment(id: number): Promise<Result> {
  try {
    await manageable(id);
    await prisma.assessment.update({ where: { id }, data: { status: "CLOSED" } });
    const open = await prisma.assessmentAttempt.findMany({ where: { assessmentId: id, status: "IN_PROGRESS" }, select: { id: true } });
    for (const x of open) await handIn(x.id);
    refresh();
    return { ok: true, message: open.length ? `Closed · ${open.length} unfinished ${open.length === 1 ? "script was" : "scripts were"} handed in` : "Closed" };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteAssessment(id: number): Promise<Result> {
  try {
    const { a } = await manageable(id);
    if (a.status !== "DRAFT" || (await prisma.assessmentAttempt.count({ where: { assessmentId: id } }))) return { ok: false, error: "Only drafts nobody has started can be deleted. Close it instead." };
    await prisma.assessment.delete({ where: { id } });
    refresh();
    return { ok: true, message: "Draft deleted" };
  } catch (e) {
    return fail(e);
  }
}

/* ------------------------------------------------------------------ sitting it (students) */

async function myAttempt(attemptId: number) {
  const me = await assertRole("student");
  const at = await prisma.assessmentAttempt.findUnique({ where: { id: attemptId }, include: { assessment: true } });
  if (!at || at.studentId !== me.id) throw new Error("Not found.");
  return { me, at };
}

export async function startAttempt(assessmentId: number): Promise<Result<{ attemptId: number }>> {
  const me = await assertRole("student");
  const a = await prisma.assessment.findUnique({ where: { id: assessmentId }, include: { targets: { where: { studentId: me.id } } } });
  if (!a || !a.targets.length) return { ok: false, error: "Not found." };
  const existing = await prisma.assessmentAttempt.findUnique({ where: { assessmentId_studentId: { assessmentId, studentId: me.id } } });
  if (existing) return { ok: true, data: { attemptId: existing.id } };
  const w = examWindow(a);
  if (w !== "open") return { ok: false, error: w === "upcoming" ? "It hasn’t opened yet." : "It has closed." };
  const now = new Date();
  const at = await prisma.assessmentAttempt
    .create({ data: { assessmentId, studentId: me.id, startedAt: now, deadlineAt: deadlineFor(a, now) } })
    .catch(async () => prisma.assessmentAttempt.findUniqueOrThrow({ where: { assessmentId_studentId: { assessmentId, studentId: me.id } } }));
  refresh();
  return { ok: true, data: { attemptId: at.id } };
}

const tooLate = (at: { deadlineAt: Date | null }) => !!at.deadlineAt && Date.now() > +at.deadlineAt + SUBMIT_GRACE_MS;

/** Autosave of typed answers while sitting it. */
export async function saveAnswers(attemptId: number, answers: { questionId: number; response: string }[]): Promise<Result> {
  try {
    const { at } = await myAttempt(attemptId);
    if (at.status !== "IN_PROGRESS") return { ok: false, error: "Already handed in." };
    if (tooLate(at)) return { ok: false, error: "Time is up." };
    const qIds = new Set((await prisma.assessmentQuestion.findMany({ where: { assessmentId: at.assessmentId }, select: { id: true } })).map((q) => q.id));
    const valid = answers.filter((x) => qIds.has(x.questionId)).slice(0, 300);
    await prisma.$transaction(
      valid.map((x) =>
        prisma.attemptAnswer.upsert({
          where: { attemptId_questionId: { attemptId, questionId: x.questionId } },
          create: { attemptId, questionId: x.questionId, response: x.response.slice(0, 20000) },
          update: { response: x.response.slice(0, 20000) },
        }),
      ),
    );
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** The pages of a written script (PDF or photos), in order. */
export async function setScriptFiles(attemptId: number, fileIds: string[]): Promise<Result> {
  try {
    const { me, at } = await myAttempt(attemptId);
    if (at.status !== "IN_PROGRESS") return { ok: false, error: "Already handed in." };
    if (tooLate(at)) return { ok: false, error: "Time is up." };
    const files = await prisma.storedFile.findMany({ where: { id: { in: fileIds } }, select: { id: true, purpose: true, ownerId: true } });
    if (files.length !== fileIds.length || files.some((f) => f.purpose !== "script" || f.ownerId !== me.id)) return { ok: false, error: "Upload the pages again." };
    await prisma.$transaction([
      prisma.attemptFile.deleteMany({ where: { attemptId } }),
      prisma.attemptFile.createMany({ data: fileIds.map((fileId, position) => ({ attemptId, fileId, position })) }),
    ]);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function submitAttempt(attemptId: number, answers?: { questionId: number; response: string }[]): Promise<Result> {
  try {
    const { at } = await myAttempt(attemptId);
    if (at.status !== "IN_PROGRESS") return { ok: true, message: "Handed in" };
    if (answers?.length && !tooLate(at)) await saveAnswers(attemptId, answers);
    if (at.assessment.answerMode === "UPLOAD" && !tooLate(at) && !(await prisma.attemptFile.count({ where: { attemptId } })))
      return { ok: false, error: "Upload your answer pages first." };
    await handIn(attemptId);
    refresh();
    return { ok: true, message: "Handed in · your teacher will release your marks once they are checked" };
  } catch (e) {
    return fail(e);
  }
}

/* ------------------------------------------------------------------ checking marks (teacher) */

const MarksInput = z.object({
  answers: z.array(z.object({ questionId: z.number().int(), score: z.number().nullable(), feedback: z.string().trim().max(2000).optional().nullable() })),
  teacherComment: z.string().trim().max(3000).optional().nullable(),
});
export type MarksInputT = z.input<typeof MarksInput>;

async function manageableAttempt(attemptId: number) {
  const at = await prisma.assessmentAttempt.findUnique({ where: { id: attemptId }, include: { assessment: { include: { questions: true } } } });
  if (!at) throw new Error("Script not found.");
  const { me } = await manageable(at.assessmentId);
  return { me, at };
}

export async function saveMarks(attemptId: number, input: MarksInputT, approve = false): Promise<Result> {
  try {
    const { me, at } = await manageableAttempt(attemptId);
    if (at.status === "RELEASED") return { ok: false, error: "These results have been released and can’t change." };
    if (at.status === "IN_PROGRESS") return { ok: false, error: "Wait until it has been handed in." };
    const p = MarksInput.safeParse(input);
    if (!p.success) return { ok: false, error: "Check the marks." };
    const qs = new Map(at.assessment.questions.map((q) => [q.id, q]));
    await prisma.$transaction(async (tx) => {
      for (const x of p.data.answers) {
        const q = qs.get(x.questionId);
        if (!q) continue;
        const finalScore = x.score === null ? null : clampMark(x.score, q.marks);
        await tx.attemptAnswer.upsert({
          where: { attemptId_questionId: { attemptId, questionId: q.id } },
          create: { attemptId, questionId: q.id, finalScore, feedback: x.feedback || null },
          update: { finalScore, feedback: x.feedback || null },
        });
      }
      await tx.assessmentAttempt.update({ where: { id: attemptId }, data: { teacherComment: p.data.teacherComment || null } });
      await recomputeScore(attemptId, tx);
    });
    if (approve) {
      const answers = await prisma.attemptAnswer.findMany({ where: { attemptId }, include: { question: { select: { label: true, position: true } } } });
      const byQ = new Map(answers.map((a) => [a.questionId, a]));
      const missing = at.assessment.questions.sort((a, b) => a.position - b.position).find((q) => {
        const a = byQ.get(q.id);
        return !a || countedScore(a) === null;
      });
      if (missing) return { ok: false, error: `Give a mark for question ${missing.label} before approving.` };
      await prisma.assessmentAttempt.update({ where: { id: attemptId }, data: { status: "TEACHER_APPROVED", teacherApprovedAt: new Date(), teacherApprovedById: me.id, officeNote: null } });
    } else if (at.status === "TEACHER_APPROVED") {
      // A change after approving sends it back to the teacher's own queue.
      await prisma.assessmentAttempt.update({ where: { id: attemptId }, data: { status: "MARKED", teacherApprovedAt: null, teacherApprovedById: null } });
    }
    refresh();
    return { ok: true, message: approve ? "Approved · sent to the office to release" : "Marks saved" };
  } catch (e) {
    return fail(e);
  }
}

/* ------------------------------------------------------------------ releasing (office) */

export async function releaseResults(attemptIds: number[]): Promise<Result> {
  const me = await assertRole("admin");
  const r = await prisma.assessmentAttempt.updateMany({
    where: { id: { in: attemptIds }, status: "TEACHER_APPROVED" },
    data: { status: "RELEASED", releasedAt: new Date(), releasedById: me.id },
  });
  refresh();
  if (!r.count) return { ok: false, error: "Nothing to release: only results the teacher approved can be released." };
  return { ok: true, message: `${r.count} ${r.count === 1 ? "result" : "results"} released to students and parents` };
}

export async function sendBackToTeacher(attemptId: number, note: string): Promise<Result> {
  await assertRole("admin");
  if (!note.trim()) return { ok: false, error: "Say what needs another look." };
  const r = await prisma.assessmentAttempt.updateMany({
    where: { id: attemptId, status: "TEACHER_APPROVED" },
    data: { status: "MARKED", officeNote: note.trim().slice(0, 1000), teacherApprovedAt: null, teacherApprovedById: null },
  });
  refresh();
  return r.count ? { ok: true, message: "Sent back to the teacher" } : { ok: false, error: "Only results waiting for the office can be sent back." };
}
