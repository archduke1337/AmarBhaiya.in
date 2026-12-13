import { describe, expect, it } from "vitest";

import {
  escapePdfText,
  generateCertificatePdf,
} from "@amarbhaiya/server/certificates/pdf";

const SAMPLE = {
  studentName: "Asha Verma",
  courseTitle: "Class 10 Mathematics",
  issuedAtISO: "2026-12-14T10:30:00.000Z",
  certificateId: "cert123abc",
  verifyUrl: "https://amarbhaiya.in/certificates/cert123abc",
};

function asLatin1(buffer: Buffer): string {
  return buffer.toString("latin1");
}

describe("certificate PDF generation", () => {
  it("produces a PDF 1.4 single landscape page with expected content", () => {
    const pdf = generateCertificatePdf(SAMPLE);
    const text = asLatin1(pdf);

    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("%%EOF");
    // /Type /Page but not merely the /Pages node.
    expect(text).toMatch(/\/Type \/Page(?!s)/);
    expect(text).toContain("/MediaBox [0 0 842 595]");
    expect(text).toContain("/BaseFont /Helvetica");
    expect(text).toContain("/BaseFont /Helvetica-Bold");
    expect(text).toContain("Certificate of Completion");
    expect(text).toContain("Asha Verma");
    expect(text).toContain("Class 10 Mathematics");
    expect(text).toContain("Issued on 14 December 2026");
    expect(text).toContain("Certificate ID: cert123abc");
    expect(text).toContain(
      "Verify at: https://amarbhaiya.in/certificates/cert123abc"
    );
    // Border rectangle operator drawn.
    expect(text).toContain(" re S");
  });

  it("writes a parseable xref whose offsets point at objects", () => {
    const pdf = generateCertificatePdf(SAMPLE);
    const text = asLatin1(pdf);

    const startxrefMatch = /startxref\s+(\d+)\s+%%EOF/.exec(text);
    expect(startxrefMatch).not.toBeNull();
    const xrefOffset = Number(startxrefMatch?.[1]);
    expect(text.slice(xrefOffset, xrefOffset + 4)).toBe("xref");

    const headerMatch = /xref\n0 (\d+)\n/.exec(text.slice(xrefOffset));
    expect(headerMatch).not.toBeNull();
    const count = Number(headerMatch?.[1]);
    expect(count).toBeGreaterThan(1);

    const entriesStart = xrefOffset + (headerMatch?.[0].length ?? 0);
    const lines = text.slice(entriesStart).split("\n");
    // lines[0] is the free entry; object entries follow.
    for (let i = 1; i < count; i++) {
      const entry = lines[i] ?? "";
      const offset = Number(entry.slice(0, 10));
      expect(entry.slice(11, 16)).toBe("00000");
      expect(entry.trim().endsWith("n")).toBe(true);
      const atOffset = text.slice(offset, offset + 32);
      expect(atOffset).toMatch(new RegExp(`^${i} 0 obj`));
      expect(atOffset).toContain("obj");
    }
  });

  it("declares a stream /Length matching the actual stream bytes", () => {
    const pdf = generateCertificatePdf(SAMPLE);
    const text = asLatin1(pdf);

    const lengthMatch = /<< \/Length (\d+) >>\nstream\n/.exec(text);
    expect(lengthMatch).not.toBeNull();
    const declared = Number(lengthMatch?.[1]);
    const streamStart = (lengthMatch?.index ?? 0) + (lengthMatch?.[0].length ?? 0);
    const streamEnd = text.indexOf("\nendstream", streamStart);
    expect(streamEnd).toBeGreaterThan(streamStart);
    expect(Buffer.byteLength(text.slice(streamStart, streamEnd), "latin1")).toBe(
      declared
    );
  });

  it("escapes parentheses and backslashes in names", () => {
    const pdf = generateCertificatePdf({
      ...SAMPLE,
      studentName: "Ann (Test) \\ Singh",
    });
    const text = asLatin1(pdf);

    expect(text).toContain("(Ann \\(Test\\) \\\\ Singh)");
    // The raw, unescaped name must not appear as a literal string.
    expect(text).not.toContain("(Ann (Test) \\ Singh)");
  });

  it("preserves Latin-1 but transliterates non-Latin1 to '?'", () => {
    expect(escapePdfText("José")).toBe("José");
    expect(escapePdfText("李雷")).toBe("??");
    expect(escapePdfText("a\u{1F600}b")).toBe("a?b");

    const pdf = generateCertificatePdf({
      ...SAMPLE,
      studentName: "José 李雷",
    });
    const text = asLatin1(pdf);

    expect(text).toContain("(José ??)");
    expect(text).not.toContain("李");
    // Every byte round-trips through Latin-1 (no stray UTF-8 sequences).
    expect(Buffer.from(text, "latin1").equals(pdf)).toBe(true);
  });

  it("falls back gracefully for empty names and invalid dates", () => {
    const pdf = generateCertificatePdf({
      ...SAMPLE,
      studentName: "   ",
      courseTitle: "",
      issuedAtISO: "not-a-date",
    });
    const text = asLatin1(pdf);

    expect(text).toContain("(Student)");
    expect(text).toContain("(Course)");
    expect(text).toContain("Issued on not-a-date");
  });
});
