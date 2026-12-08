import "server-only";
import prisma from "@/lib/prisma";
import { fullName } from "@/lib/format";

/** What the group form needs: teachers with the subjects they teach, subjects, levels. */
export async function groupFormData() {
  const [teachers, subjects, levels] = await Promise.all([
    prisma.teacher.findMany({ where: { user: { active: true } }, include: { user: true, subjects: true }, orderBy: { user: { firstName: "asc" } } }),
    prisma.subject.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.level.findMany({ orderBy: [{ curriculum: "asc" }, { sortOrder: "asc" }], select: { id: true, curriculum: true, name: true } }),
  ]);
  return {
    teachers: teachers.map((t) => ({ id: t.id, name: fullName(t.user), subjectIds: t.subjects.map((s) => s.subjectId) })),
    subjects,
    levels: levels.map((l) => ({ ...l, curriculum: String(l.curriculum) })),
  };
}
