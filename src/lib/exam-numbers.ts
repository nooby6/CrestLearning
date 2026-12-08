/** Reading numbers the way students and mark schemes write them. Pure: safe anywhere. */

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
