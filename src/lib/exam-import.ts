import "server-only";
import prisma from "./prisma";
import { signedDownloadUrl } from "./storage";
import { parseMarkScheme, parsePaper, pdfPages } from "./paper-reader";

/**
 * Fills an exam's questions from its uploaded question paper, and their answers from the mark scheme,
 * by reading the PDFs' text. The teacher checks the result before publishing.
 */

async function fileBytes(fileId: string): Promise<{ bytes: Uint8Array; name: string; mimeType: string }> {
  const f = await prisma.storedFile.findUnique({ where: { id: fileId }, include: { data: true } });
  if (!f) throw new ImportError("The file is missing. Upload it again.");
  if (f.storage === "blob" && f.blobPathname) {
    const res = await fetch(await signedDownloadUrl(f.blobPathname, 10));
    if (!res.ok) throw new ImportError(`“${f.name}” couldn’t be opened.`);
    return { bytes: new Uint8Array(await res.arrayBuffer()), name: f.name, mimeType: f.mimeType };
  }
  if (!f.data) throw new ImportError(`“${f.name}” couldn’t be opened.`);
  return { bytes: new Uint8Array(f.data.bytes), name: f.name, mimeType: f.mimeType };
}

export class ImportError extends Error {}

async function readPages(fileId: string) {
  const f = await fileBytes(fileId);
  if (f.mimeType !== "application/pdf") throw new ImportError("Questions can only be read from a PDF. Photos of pages have no text to read: type the questions in instead.");
  let pages: string[][];
  try {
    pages = await pdfPages(f.bytes);
  } catch {
    throw new ImportError(`“${f.name}” couldn’t be read. If it is password-protected, upload an unprotected copy.`);
  }
  if (pages.every((p) => p.length === 0))
    throw new ImportError(`“${f.name}” is a scan (pictures of pages), so there is no text to read. Upload the exam board’s original PDF, or type the questions in.`);
  return pages;
}

/** Reads the question paper into questions (added after any already there). Returns how many were added. */
export async function importQuestionsFromPaper(assessmentId: number): Promise<number> {
  const a = await prisma.assessment.findUniqueOrThrow({ where: { id: assessmentId } });
  if (!a.paperFileId) throw new ImportError("Upload the question paper first.");
  const read = parsePaper(await readPages(a.paperFileId));
  if (!read.length) throw new ImportError("No numbered questions with marks (like “[2]”) were found in that PDF. Check it is the question paper, or type the questions in.");
  const answers = a.markSchemeFileId ? parseMarkScheme(await readPages(a.markSchemeFileId).catch(() => []), read) : [];
  const start = (await prisma.assessmentQuestion.count({ where: { assessmentId } })) + 1;
  await prisma.assessmentQuestion.createMany({
    data: read.map((q, i) => {
      const ms = answers.find((x) => x.label === q.label);
      const answer = ms?.answer ?? null;
      // Keeps the type the paper shows; a mark scheme uploaded later fills in the answers, and publishing
      // asks for any still missing.
      const type = q.type;
      return {
        assessmentId,
        position: start + i,
        label: q.label.slice(0, 20),
        type,
        prompt: q.prompt.slice(0, 5000),
        options: q.type === "MCQ" ? q.options.slice(0, 10) : undefined,
        answer,
        markScheme: ms?.scheme ? ms.scheme.slice(0, 5000) : null,
        marks: Math.max(1, Math.min(100, q.marks)),
      };
    }),
  });
  return read.length;
}

/** Fills answers and marking notes from the mark scheme for questions that don't have them yet. Returns how many were filled. */
export async function applyMarkScheme(assessmentId: number): Promise<number> {
  const a = await prisma.assessment.findUniqueOrThrow({ where: { id: assessmentId }, include: { questions: true } });
  if (!a.markSchemeFileId || !a.questions.length) return 0;
  const answers = parseMarkScheme(await readPages(a.markSchemeFileId), a.questions);
  let filled = 0;
  for (const ms of answers) {
    const q = a.questions.find((x) => x.label === ms.label)!;
    const data: { answer?: string; markScheme?: string } = {};
    if (!q.answer && ms.answer && q.type !== "LONG") data.answer = ms.answer;
    if (!q.markScheme && ms.scheme) data.markScheme = ms.scheme.slice(0, 5000);
    if (Object.keys(data).length) {
      await prisma.assessmentQuestion.update({ where: { id: q.id }, data });
      filled++;
    }
  }
  return filled;
}
