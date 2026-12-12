import assert from "node:assert/strict";
import { PDFParse } from "pdf-parse";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import test from "node:test";
import { createPdfReport } from "../src/services/pdfReport.js";

function reportFixture() {
  const categories = [
    ["experience", "Experience"],
    ["summary", "Summary"],
    ["skills", "Skills"],
    ["education", "Education"],
    ["grammar", "Grammar"],
    ["ats", "ATS compatibility"],
    ["readability", "Readability"],
  ].map(([id, name]) => ({
    id,
    name,
    status: "scored",
    score: 70,
    explanation: "Use concrete, verifiable evidence.",
    weaknesses: [],
    suggestions: [],
  }));
  return {
    originalFilename: "resume.pdf",
    jobDescriptionProvided: true,
    sections: [{
      id: "experience",
      heading: "EXPERIENCE",
      text: "Built web apps with React for a small business.",
    }],
    structuredResults: {
      schemaVersion: 1,
      overallScore: 70,
      scoreLabel: "GETTING THERE",
      overallSummary: "Strong foundations with room to show impact.",
      roast: { mild: "Good start.", medium: "Show the results.", savage: "Where is the impact?" },
      categories,
      keyWeaknesses: [
        { title: "Limited metrics", reason: "Results are not quantified." },
        { title: "Short summary", reason: "The target role is unclear." },
        { title: "Skills list", reason: "Tools need context." },
      ],
      recommendations: [
        { title: "Add impact", why: "Show outcomes if accurate.", priority: "high" },
        { title: "Tune summary", why: "Name the target role.", priority: "medium" },
        { title: "Review skills", why: "Group related skills.", priority: "medium" },
        { title: "Proofread", why: "Check final formatting.", priority: "low" },
      ],
      sentenceRewrites: [{
        original: "Built web apps with React",
        problem: "Missing outcome.",
        improved: "Built web apps with React, improving [verified result].",
        why: "A measured result can clarify the work.",
        missingInfo: ["Add a number only if known."],
      }],
      positiveHighlights: ["Relevant frontend experience."],
      marks: [{
        sectionId: "experience",
        quote: "Built web apps with React",
        type: "circle",
        note: { mild: "Show what changed.", medium: "Add the result.", savage: "The impact is missing." },
      }],
      sectionNotes: [],
      jobMatch: {
        matchScore: 65,
        found: ["React"],
        missing: ["TypeScript"],
        advice: "Add a missing skill only if you genuinely have it.",
      },
    },
  };
}

test("generates an embedded-font PDF with marked resume and full report sections", async () => {
  const report = reportFixture();
  report.extractionTruncated = true;
  report.extractionCharacterLimit = 7_000;
  const pdf = await createPdfReport({ report, heat: "Medium" });
  assert.equal(pdf.subarray(0, 4).toString("ascii"), "%PDF");
  assert.match(pdf.toString("latin1"), /FontFile2/u);

  const parser = new PDFParse({ data: pdf });
  try {
    const extracted = await parser.getText();
    for (const phrase of [
      "70/100",
      "GETTING THERE",
      "Show the results.",
      "Built web apps with React",
      "Add the result.",
      "Key weaknesses",
      "Recommendations",
      "Category scores",
      "Job match",
      "This AI assessment is feedback",
      "Only the first 7,000 characters of extracted text were analyzed",
      "This score reflects a partial text extract",
    ]) {
      assert.ok(extracted.text.includes(phrase), `PDF text should include: ${phrase}`);
    }
    assert.ok(
      extracted.pages.some((page) => page.text.includes("Built web apps with React")
        && page.text.includes("Add the result.")),
      "the marked-up resume page should include the source quote and its pen note",
    );
  } finally {
    await parser.destroy();
  }

  const parsedPdf = await getDocument({ data: new Uint8Array(pdf), useSystemFonts: true }).promise;
  try {
    const markedResumePage = await parsedPdf.getPage(2);
    const operators = await markedResumePage.getOperatorList();
    const hasPenStroke = operators.fnArray.some((operator, index) => {
      if (operator === OPS.stroke || operator === OPS.closeStroke) return true;
      if (operator !== OPS.constructPath) return false;
      const pathOperators = operators.argsArray[index]?.[0];
      return pathOperators === OPS.stroke
        || pathOperators === OPS.closeStroke
        || (Array.isArray(pathOperators)
          && (pathOperators.includes(OPS.stroke) || pathOperators.includes(OPS.closeStroke)));
    });
    assert.ok(
      hasPenStroke,
      "the marked-up resume page should contain vector pen strokes",
    );
  } finally {
    await parsedPdf.destroy();
  }
});

test("paginates long reports without blank pages, out-of-margin text, or overlapping text boxes", async () => {
  const report = reportFixture();
  report.sections = [{
    id: "experience",
    heading: "EXPERIENCE",
    text: Array.from({ length: 270 }, (_, index) =>
      `Led project ${index + 1} with a cross-functional team; documented the result and verified the outcome.`,
    ).join("\n"),
  }];
  report.structuredResults.marks = [];
  report.structuredResults.sectionNotes = [];
  const pdf = await createPdfReport({ report });
  const parsedPdf = await getDocument({ data: new Uint8Array(pdf), useSystemFonts: true }).promise;
  try {
    assert.ok(parsedPdf.numPages >= 4, `expected a multi-page report, got ${parsedPdf.numPages}`);
    assert.ok(parsedPdf.numPages <= 14, `unexpectedly excessive page count: ${parsedPdf.numPages}`);

    for (let pageNumber = 1; pageNumber <= parsedPdf.numPages; pageNumber += 1) {
      const page = await parsedPdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const items = content.items.filter((item) => item.str && item.str.trim());
      assert.ok(items.length > 0, `page ${pageNumber} should not be blank`);

      const boxes = items.map((item) => ({
        text: item.str,
        left: item.transform[4],
        right: item.transform[4] + item.width,
        top: 792 - item.transform[5] - item.height,
        bottom: 792 - item.transform[5],
      }));
      for (const box of boxes) {
        assert.ok(box.left >= 43, `text starts outside the left margin on page ${pageNumber}: ${box.text}`);
        assert.ok(box.right <= 569, `text ends outside the right margin on page ${pageNumber} at ${box.left}..${box.right}: ${box.text}`);
        assert.ok(box.top >= 42, `text starts outside the top margin on page ${pageNumber} at ${box.top}..${box.bottom}: ${box.text}`);
        assert.ok(box.bottom <= 750, `text ends outside the bottom margin on page ${pageNumber}: ${box.text}`);
      }

      for (let first = 0; first < boxes.length; first += 1) {
        for (let second = first + 1; second < boxes.length; second += 1) {
          const a = boxes[first];
          const b = boxes[second];
          const horizontalOverlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const verticalOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          assert.ok(
            horizontalOverlap <= 1 || verticalOverlap <= 1,
            `text boxes overlap on page ${pageNumber}: "${a.text}" / "${b.text}"`,
          );
        }
      }
    }
  } finally {
    await parsedPdf.destroy();
  }
});
