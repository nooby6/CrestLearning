/**
 * Reads an exam paper PDF into questions, and its mark scheme into answers, from the PDF's own text.
 * It follows how exam papers are laid out (numbered questions, parts (a), (i), marks in [brackets],
 * multiple-choice options A–D, "speed = ........ m/s" answer lines) and leaves the teacher to check the result.
 * Works for papers that contain text (as downloaded from the exam boards); a scan has no text to read.
 */
import { parseNumber } from "./exam-numbers";

export type ReadQuestion = {
  /** No marks were printed for it: 1 mark was assumed. */
  marksGuessed?: boolean;
  label: string;
  type: "MCQ" | "NUMERIC" | "SHORT" | "LONG";
  prompt: string;
  options: string[];
  marks: number;
  /** "m/s" when the paper asks for "speed = ........ m/s". */
  unit: string | null;
};

/* ------------------------------------------------------------------ PDF → lines */

/** The text of each page as lines, top to bottom (pieces on the same baseline joined left to right). */
export async function pdfPages(bytes: Uint8Array): Promise<string[][]> {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes);
  const pages: string[][] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const tc = await page.getTextContent();
    const rows: { y: number; items: { x: number; s: string }[] }[] = [];
    for (const it of tc.items as { str?: string; transform?: number[] }[]) {
      if (!it.str || !it.str.trim() || !it.transform) continue;
      const y = it.transform[5];
      const row = rows.find((r) => Math.abs(r.y - y) <= 2.5);
      if (row) row.items.push({ x: it.transform[4], s: it.str });
      else rows.push({ y, items: [{ x: it.transform[4], s: it.str }] });
    }
    pages.push(
      rows
        .sort((a, b) => b.y - a.y)
        .map((r) =>
          r.items
            .sort((a, b) => a.x - b.x)
            .map((t) => t.s)
            .join(" ")
            .replace(/\s+/g, " ")
            .trim(),
        )
        .filter(Boolean),
    );
  }
  return pages;
}

/* ------------------------------------------------------------------ question paper */

const NOISE = [
  /^©/,
  /UCLES|Cambridge (University Press|Assessment)|Pearson Education|Edexcel Ltd|IBO \d{4}/i,
  /^\[?Turn over\]?$/i,
  /^DO NOT WRITE (IN THIS|IN THE) (MARGIN|AREA)/i,
  /^BLANK PAGE$/i,
  /^This document (has|consists of) \d+/i,
  /^Permission to reproduce/i,
  /^\*\s*[\d\s]+\*$/, // candidate barcode
  /^(Question|Answer|Marks)( (Question|Answer|Marks|Guidance))*$/i,
  /^[.\s_…·-]{6,}$/, // answer lines
];
const isNoise = (l: string) => NOISE.some((r) => r.test(l));
const stripDots = (l: string) => l.replace(/[._…·]{4,}/g, " ").replace(/\s+/g, " ").trim();

const ROMAN = "(?:i{1,3}|iv|v|vi{1,3}|ix|x)";
// "[2]", "[2 marks]", "(2 marks)", "(1 mark)" at the end of a line.
const MARKS_AT_END = /(?:\[(\d{1,2})(?:\s*marks?)?\]|\((\d{1,2})\s*marks?\))\s*$/i;
const TOTAL = /\[\s*Total\s*:?\s*\d+\s*\]/i;
const answerLine = /^([A-Za-z][\w\s()/,-]{0,40}?)\s*=\s*\.{3,}\s*([^\[.]*?)\s*(\[\d{1,2}\])?\s*$/;

/**
 * Splits the paper's lines into markable parts. A part ends where its marks are printed, e.g. "[2]".
 * Text before the first part of a question (its stem) is put in front of that first part.
 */
export function parsePaper(pages: string[][]): ReadQuestion[] {
  const out: ReadQuestion[] = [];
  let expected = 1;
  let num: number | null = null;
  let letter: string | null = null;
  let roman: string | null = null;
  let buf: string[] = [];
  let unit: string | null = null;
  let sawAnswerLine = false;

  const label = () => `${num}${letter ? `(${letter})` : ""}${roman ? `(${roman})` : ""}`;
  /** Ends the current part. Text left over when a new question starts had no marks printed: kept, at 1 mark, to check. */
  const flush = (marks: number | null) => {
    const text = buf.join("\n").trim();
    if (num !== null && text) out.push({ ...build(label(), text, marks ?? 1, unit, sawAnswerLine), ...(marks === null ? { marksGuessed: true } : {}) });
    buf = [];
    unit = null;
    sawAnswerLine = false;
  };

  for (const [pi, page] of pages.entries()) {
    for (const [li, raw] of page.entries()) {
      let line = raw.trim();
      // Page numbers printed at the top of the page.
      if (li < 2 && /^\d{1,3}$/.test(line) && Number(line) === pi + 1) continue;
      if (isNoise(line) || TOTAL.test(line) && !line.replace(TOTAL, "").trim()) continue;
      line = line.replace(TOTAL, "").trim();

      // A new question: its number, alone or followed by text or a part.
      const q = line.match(/^(\d{1,2})(?:\s+(.*))?$/);
      if (q && Number(q[1]) === expected && !/^(hour|minute|mark|page|kg|g|m|s|cm)\b/i.test(q[2] ?? "")) {
        if (buf.length) flush(null);
        num = expected++;
        letter = null;
        roman = null;
        buf = [];
        line = (q[2] ?? "").trim();
        if (!line) continue;
      }
      if (num === null) continue; // cover page, instructions

      // Parts: (a) and (i), possibly both on one line. "(i)" is a sub-part, except straight after part (h).
      const sub = line.match(new RegExp(`^\\((${ROMAN})\\)\\s*(.*)$`));
      const part = line.match(new RegExp(`^\\(([a-z])\\)\\s*(?:\\((${ROMAN})\\)\\s*)?(.*)$`));
      const isSub = !!sub && letter !== null && !(letter === "h" && sub[1] === "i" && roman === null);
      if (isSub) {
        roman = sub![1];
        line = sub![2].trim();
      } else if (part) {
        letter = part[1];
        roman = part[2] ?? null;
        line = part[3].trim();
      }

      const ans = line.match(answerLine);
      if (ans) {
        sawAnswerLine = true;
        unit = ans[2]?.trim() || unit;
      }
      const m = line.match(MARKS_AT_END);
      const text = stripDots(ans ? "" : line.replace(MARKS_AT_END, ""));
      if (text) buf.push(text);
      if (m) flush(Number(m[1] ?? m[2]));
    }
  }
  return out;
}

function build(label: string, text: string, marks: number, unit: string | null, sawAnswerLine: boolean): ReadQuestion {
  const lines = text.split("\n");
  // Multiple choice: three or more options A, B, C(, D) in order, each on its own line.
  const optStart = lines.findIndex((l, i) => /^A\s+\S/.test(l) && /^B\s+\S/.test(lines[i + 1] ?? "") && /^C\s+\S/.test(lines[i + 2] ?? ""));
  if (optStart >= 0) {
    const options: string[] = [];
    for (let i = optStart, c = 65; i < lines.length && lines[i].startsWith(String.fromCharCode(c) + " "); i++, c++) options.push(lines[i].slice(2).trim());
    const prompt = [...lines.slice(0, optStart), ...lines.slice(optStart + options.length)].join(" ").trim();
    return { label, type: "MCQ", prompt, options, marks, unit: null };
  }
  // Options written on one line: "A nucleus B cytoplasm C membrane D wall".
  for (let i = lines.length - 1; i >= 0; i--) {
    const inline = lines[i].match(/(?:^|\s)A\s+(.+?)\s+B\s+(.+?)\s+C\s+(.+?)(?:\s+D\s+(.+?))?(?:\s+E\s+(.+?))?\s*$/);
    const opts = inline?.slice(1).filter((x): x is string => !!x) ?? [];
    if (opts.length >= 3 && opts.every((o) => !/^[A-E]$/.test(o))) {
      const before = lines[i].slice(0, lines[i].length - inline![0].length).trim();
      const prompt = [...lines.slice(0, i), before, ...lines.slice(i + 1)].join(" ").replace(/\s+/g, " ").trim();
      return { label, type: "MCQ", prompt, options: opts, marks, unit: null };
    }
  }
  const prompt = lines.join(" ").replace(/\s+/g, " ").trim() + (unit ? ` (Give your answer in ${unit}.)` : "");
  return { label, type: sawAnswerLine && unit !== null ? "NUMERIC" : "LONG", prompt, options: [], marks, unit };
}

/* ------------------------------------------------------------------ mark scheme */

export type ReadAnswer = { label: string; answer: string | null; scheme: string };

const normLabel = (s: string) => s.replace(/\s+/g, "").toLowerCase();
// Mark-scheme codes at the end of a row (B1, C1, M1, A1, "max 3", "[2]"). A bare number isn't stripped: it may be part of the answer.
const MARK_CODES = /(\s+(?:[ABCM]\d|max\s*\d+|\[\d+\]))+\s*$/i;
const LABEL_AT_START = new RegExp(`^(\\d{1,2}\\s*(?:\\(\\s*[a-z]\\s*\\))?\\s*(?:\\(\\s*${ROMAN}\\s*\\))?)\\s+(.+)$`);

/** Matches mark-scheme rows to the questions' labels; the rest of each row (and the lines under it) is its scheme. */
export function parseMarkScheme(pages: string[][], questions: { label: string; type: string }[]): ReadAnswer[] {
  const wanted = new Map(questions.map((q) => [normLabel(q.label), q]));
  const found = new Map<string, string[]>();
  let current: string | null = null;
  for (const page of pages)
    for (const raw of page) {
      const line = raw.trim();
      if (!line || isNoise(line)) continue;
      const m = line.match(LABEL_AT_START);
      const key = m ? normLabel(m[1]) : null;
      if (key && wanted.has(key)) {
        current = key;
        // "1 C 1": a multiple-choice answer followed by its mark.
        const first = m![2].replace(MARK_CODES, "").replace(/^([A-J])\s+\d{1,2}$/, "$1").trim();
        found.set(key, [...(found.get(key) ?? []), first]);
      } else if (current && !/^(Question|Answer|Marks|Guidance)\b/i.test(line)) {
        const rest = line.replace(MARK_CODES, "").trim();
        if (rest) found.get(current)!.push(rest);
      }
    }
  return Array.from(found.entries()).map(([key, lines]) => {
    const q = wanted.get(key)!;
    const scheme = lines.filter(Boolean).join("\n");
    let answer: string | null = null;
    if (q.type === "MCQ") answer = lines[0]?.match(/^([A-J])\b/)?.[1] ?? null;
    else if (q.type === "NUMERIC") {
      // The final answer is usually the last line, e.g. "42 000 J".
      const n = parseNumber(lines[lines.length - 1] ?? "");
      answer = n === null ? null : String(n);
    }
    // A multiple-choice row that is only the letter adds nothing beyond the answer itself.
    return { label: q.label, answer, scheme: q.type === "MCQ" && /^[A-J]$/.test(scheme.trim()) ? "" : scheme };
  });
}
