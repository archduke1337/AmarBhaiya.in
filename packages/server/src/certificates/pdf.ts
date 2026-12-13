// ── Certificate PDF writer ──────────────────────────────────────────────────
// Minimal, dependency-free PDF 1.4 generator (single page, landscape
// A4-ish 842×595pt, standard Helvetica / Helvetica-Bold Type1 fonts —
// no embedding, no external packages).
//
// Text encoding note: literal strings are WinAnsiEncoded. Characters in
// the Latin-1 range (U+0000–U+00FF, e.g. "é") are preserved as single
// bytes; characters above U+00FF (Devanagari, CJK, emoji, …) cannot be
// represented in WinAnsi and are transliterated to "?" — see
// escapePdfText. The web certificate page remains the fully
// internationalized rendering.

export type GenerateCertificatePdfInput = {
  studentName: string;
  courseTitle: string;
  /** ISO 8601 timestamp the certificate was issued at. */
  issuedAtISO: string;
  certificateId: string;
  /** Absolute public verification URL, printed on the certificate. */
  verifyUrl: string;
};

const PAGE_WIDTH = 842;
const PAGE_HEIGHT = 595;

/**
 * Escape a JS string for a PDF literal string `(…)`.
 * `\`, `(`, `)` are backslash-escaped per spec; newline/carriage-return/tab
 * become `\n`/`\r`/`\t`; other control characters become a space; any
 * character above Latin-1 (code point > 255) becomes "?" since WinAnsi
 * Helvetica cannot encode it.
 */
export function escapePdfText(input: string): string {
  let out = "";
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 63;
    if (ch === "\\") out += "\\\\";
    else if (ch === "(") out += "\\(";
    else if (ch === ")") out += "\\)";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (code < 32 || (code >= 127 && code <= 159)) out += " ";
    else if (code > 255) out += "?";
    else out += ch;
  }
  return out;
}

// Helvetica AFM advance widths (units per 1000em) for printable ASCII.
// Used only to center text and wrap long lines — approximation is fine.
const CHAR_WIDTHS: Record<string, number> = {
  " ": 278, "!": 278, '"': 355, "#": 556, $: 556, "%": 889, "&": 667,
  "'": 222, "(": 333, ")": 333, "*": 389, "+": 584, ",": 278, "-": 333,
  ".": 278, "/": 278, ":": 278, ";": 278, "<": 584, "=": 584, ">": 584,
  "?": 556, "@": 1015, "[": 278, "\\": 278, "]": 278, "^": 469, _: 556,
  "`": 222, "{": 334, "|": 260, "}": 334, "~": 584,
  "0": 556, "1": 556, "2": 556, "3": 556, "4": 556, "5": 556, "6": 556,
  "7": 556, "8": 556, "9": 556,
  A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278,
  J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722,
  S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611,
  a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222,
  j: 222, k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333,
  s: 500, t: 278, u: 556, v: 500, w: 722, x: 500, y: 500, z: 500,
};

function measureText(text: string, fontSize: number, bold: boolean): number {
  let units = 0;
  for (const ch of text) {
    // Bold (Helvetica-Bold AFM) is slightly wider on average.
    const base = CHAR_WIDTHS[ch] ?? 556;
    units += bold ? base * 1.04 : base;
  }
  return (units / 1000) * fontSize;
}

function splitLongWord(
  word: string,
  fontSize: number,
  maxWidth: number,
  bold: boolean
): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const ch of word) {
    if (current && measureText(current + ch, fontSize, bold) > maxWidth) {
      chunks.push(current);
      current = ch;
    } else {
      current += ch;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/** Greedy word-wrap to maxWidth, capped at maxLines (last line gets "..."). */
function wrapText(
  text: string,
  fontSize: number,
  maxWidth: number,
  bold: boolean,
  maxLines: number
): string[] {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return [];

  const lines: string[] = [];
  let current = "";
  const flush = () => {
    if (current) {
      lines.push(current);
      current = "";
    }
  };

  for (const word of normalized.split(" ")) {
    if (measureText(word, fontSize, bold) > maxWidth) {
      flush();
      const chunks = splitLongWord(word, fontSize, maxWidth, bold);
      chunks.forEach((chunk, index) => {
        if (index === chunks.length - 1) current = chunk;
        else lines.push(chunk);
      });
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (current && measureText(candidate, fontSize, bold) > maxWidth) {
      flush();
      current = word;
    } else {
      current = candidate;
    }
  }
  flush();

  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1] ?? "";
    while (last && measureText(`${last}...`, fontSize, bold) > maxWidth) {
      last = last.slice(0, -1);
    }
    kept[maxLines - 1] = `${last.trimEnd()}...`;
    return kept;
  }
  return lines;
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "2026-12-14T…" → "14 December 2026" (UTC, locale-independent). */
function formatIssuedDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso.replace(/\s+/g, " ").trim();
  }
  const month = MONTHS[date.getUTCMonth()] ?? "";
  return `${date.getUTCDate()} ${month} ${date.getUTCFullYear()}`;
}

function num(value: number): string {
  return String(parseFloat(value.toFixed(2)));
}

function centeredTextOp(
  font: "F1" | "F2",
  fontSize: number,
  bold: boolean,
  gray: number,
  text: string,
  y: number
): string {
  const width = measureText(text, fontSize, bold);
  const x = (PAGE_WIDTH - width) / 2;
  return (
    `BT /${font} ${fontSize} Tf ${gray} ${gray} ${gray} rg ` +
    `1 0 0 1 ${num(x)} ${num(y)} Tm (${escapePdfText(text)}) Tj ET\n`
  );
}

/**
 * Generate a single-page certificate PDF.
 * Returns the raw file bytes (PDF 1.4, xref offsets computed here).
 */
export function generateCertificatePdf({
  studentName,
  courseTitle,
  issuedAtISO,
  certificateId,
  verifyUrl,
}: GenerateCertificatePdfInput): Buffer {
  const safeStudent = studentName.replace(/\s+/g, " ").trim() || "Student";
  const safeCourse = courseTitle.replace(/\s+/g, " ").trim() || "Course";
  const safeVerifyUrl = verifyUrl.replace(/\s+/g, " ").trim();

  const nameLines = wrapText(safeStudent, 30, 700, true, 2);
  const courseLines = wrapText(safeCourse, 20, 700, true, 2);
  const verifyLines = safeVerifyUrl
    ? wrapText(`Verify at: ${safeVerifyUrl}`, 9, 700, false, 2)
    : [];

  const ops: string[] = [];
  // Borders.
  ops.push("0.15 0.15 0.15 RG\n2.5 w\n36 36 770 523 re S\n");
  ops.push("0.55 0.55 0.55 RG\n0.75 w\n45 45 752 505 re S\n");

  // Header + title.
  ops.push(centeredTextOp("F1", 12, false, 0.35, "AmarBhaiya.in", 495));
  ops.push(
    centeredTextOp("F2", 34, true, 0.08, "Certificate of Completion", 452)
  );
  ops.push("0.7 0.7 0.7 RG\n1 w\n321 428 m 521 428 l S\n");

  // Recipient + course (cursor walks down from the title).
  let y = 392;
  ops.push(centeredTextOp("F1", 14, false, 0.35, "This certifies that", y));
  y -= 44;
  for (const line of nameLines) {
    ops.push(centeredTextOp("F2", 30, true, 0.08, line, y));
    y -= 36;
  }
  y -= 8;
  ops.push(
    centeredTextOp("F1", 14, false, 0.35, "has successfully completed", y)
  );
  y -= 34;
  for (const line of courseLines) {
    ops.push(centeredTextOp("F2", 20, true, 0.08, line, y));
    y -= 26;
  }
  y -= 10;
  const dateText = formatIssuedDate(issuedAtISO);
  if (dateText) {
    ops.push(centeredTextOp("F1", 13, false, 0.2, `Issued on ${dateText}`, y));
  }

  // Footer: certificate ID + verification URL.
  ops.push(
    centeredTextOp("F1", 10, false, 0.4, `Certificate ID: ${certificateId}`, 100)
  );
  let verifyY = 82;
  for (const line of verifyLines) {
    ops.push(centeredTextOp("F1", 9, false, 0.4, line, verifyY));
    verifyY -= 13;
  }

  const streamBody = ops.join("").replace(/\n$/, "");
  const streamLength = Buffer.byteLength(streamBody, "latin1");

  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      `/Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>`,
    `<< /Length ${streamLength} >>\nstream\n${streamBody}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
  ];

  const header = "%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n";
  const chunks: string[] = [header];
  const offsets: number[] = [];
  let offset = Buffer.byteLength(header, "latin1");

  objects.forEach((body, index) => {
    offsets.push(offset);
    const chunk = `${index + 1} 0 obj\n${body}\nendobj\n`;
    chunks.push(chunk);
    offset += Buffer.byteLength(chunk, "latin1");
  });

  const xrefOffset = offset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const objOffset of offsets) {
    xref += `${String(objOffset).padStart(10, "0")} 00000 n \n`;
  }
  const trailer =
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n` +
    `startxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(xref, trailer);

  return Buffer.from(chunks.join(""), "latin1");
}
