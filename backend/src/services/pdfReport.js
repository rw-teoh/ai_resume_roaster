import PDFDocument from "pdfkit";
import { once } from "node:events";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findSourceTextSpan } from "../ai/textAnchoring.js";

const fontDirectory = fileURLToPath(new URL("../../assets/fonts/", import.meta.url));
const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 44;
const CONTENT_TOP = MARGIN + 6;
const RED = "#b3180f";
const INK = "#22201d";
const MUTED = "#65615a";
const FOOTER_Y = PAGE_HEIGHT - MARGIN - 12;
const PAGE_CONTENT_BOTTOM = FOOTER_Y - 18;
const BODY_WIDTH = 340;
const NOTE_GAP = 18;
const NOTE_X = MARGIN + BODY_WIDTH + NOTE_GAP;
const NOTE_WIDTH = PAGE_WIDTH - MARGIN - NOTE_X;
const BODY_FONT_SIZE = 9.5;
const BODY_LINE_HEIGHT = 14;

function registerFonts(document) {
  document.registerFont("Newsreader", path.join(fontDirectory, "Newsreader.ttf"));
  document.registerFont("Plex", path.join(fontDirectory, "IBMPlexSans.ttf"));
  document.registerFont("Caveat", path.join(fontDirectory, "Caveat.ttf"));
}

function ensureSpace(document, height) {
  if (document.y + height > PAGE_CONTENT_BOTTOM) {
    document.addPage();
    document.y = CONTENT_TOP;
  }
}

function addParagraph(document, text, {
  font = "Plex",
  size = 10,
  color = INK,
  width = PAGE_WIDTH - MARGIN * 2,
  lineGap = 3,
} = {}) {
  document.font(font).fontSize(size).fillColor(color);
  const height = document.heightOfString(text, { width, lineGap });
  ensureSpace(document, height + 8);
  document.text(text, MARGIN, document.y, { width, lineGap, paragraphGap: 0 });
  document.y += 8;
}

function addSectionTitle(document, title) {
  document.font("Newsreader").fontSize(17).fillColor(INK);
  const height = document.heightOfString(title, { width: PAGE_WIDTH - MARGIN * 2 });
  ensureSpace(document, height + 8);
  document.text(title, MARGIN, document.y, { width: PAGE_WIDTH - MARGIN * 2 });
  document.y += 7;
}

function drawScoreStamp(document, score, label) {
  const x = PAGE_WIDTH - MARGIN - 112;
  const y = 52;
  document.save();
  document.lineWidth(2.5).strokeColor(RED).rect(x, y, 112, 82).stroke();
  document.lineWidth(1).rect(x + 5, y + 5, 102, 72).stroke();
  document.restore();
  document.font("Caveat").fontSize(34).fillColor(RED)
    .text(`${score}/100`, x + 8, y + 7, { width: 96, align: "center" });
  document.font("Plex").fontSize(8).fillColor(RED)
    .text(label, x + 8, y + 54, { width: 96, align: "center" });
}

function categoryText(category) {
  return category.status === "scored"
    ? `${category.name}: ${category.score}/100 — ${category.explanation}`
    : `${category.name}: Not enough information — ${category.explanation}`;
}

function splitLongWord(document, word, width) {
  if (document.widthOfString(word) <= width) return [word];
  const characters = Array.from(word);
  const chunks = [];
  let chunk = "";
  for (const character of characters) {
    if (chunk && document.widthOfString(chunk + character) > width) {
      chunks.push(chunk);
      chunk = character;
    } else {
      chunk += character;
    }
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

function buildWrappedLines(document, text, width, fontSize) {
  const normalized = text.replace(/\s+/gu, " ").trim();
  const words = [...normalized.matchAll(/\S+/gu)];
  const lines = [];
  let currentText = "";
  let currentStart = 0;
  let currentEnd = 0;
  document.font("Plex").fontSize(fontSize);

  const pushLine = () => {
    if (!currentText) return;
    lines.push({ text: currentText, start: currentStart, end: currentEnd });
    currentText = "";
  };

  for (const wordMatch of words) {
    const word = wordMatch[0];
    const wordStart = wordMatch.index;
    const wordChunks = splitLongWord(document, word, width);
    let offset = 0;
    for (const wordChunk of wordChunks) {
      const start = wordStart + offset;
      const end = start + wordChunk.length;
      const candidate = currentText ? `${currentText} ${wordChunk}` : wordChunk;
      if (currentText && document.widthOfString(candidate) > width) pushLine();
      if (!currentText) {
        currentStart = start;
        currentText = wordChunk;
      } else {
        currentText += ` ${wordChunk}`;
      }
      currentEnd = end;
      offset += wordChunk.length;
      if (wordChunks.length > 1) pushLine();
    }
  }
  pushLine();
  return { normalized, lines };
}

function drawMarkSegment(document, mark, x, y, prefix, markedText) {
  if (!markedText) return;
  const left = x + document.widthOfString(prefix);
  const width = Math.max(4, document.widthOfString(markedText));
  document.save().lineWidth(1.7).strokeColor(RED);
  if (mark.type === "circle") {
    document.ellipse(left + width / 2, y + BODY_FONT_SIZE / 2, width / 2 + 3, BODY_FONT_SIZE / 2 + 3).stroke();
  } else if (mark.type === "strike") {
    document.moveTo(left, y + BODY_FONT_SIZE * 0.62).lineTo(left + width, y + BODY_FONT_SIZE * 0.48).stroke();
  } else {
    const step = Math.max(3, Math.min(7, width / 12));
    document.moveTo(left, y + BODY_FONT_SIZE + 1);
    for (let offset = 0; offset < width; offset += step) {
      const direction = Math.floor(offset / step) % 2 === 0 ? -2 : 2;
      document.lineTo(left + offset + step, y + BODY_FONT_SIZE + 1 + direction);
    }
    document.stroke();
  }
  document.restore();
}

function noteHeight(document, text) {
  document.font("Caveat").fontSize(12);
  return document.heightOfString(text, { width: NOTE_WIDTH, lineGap: 1 }) + 5;
}

function drawSectionNote(document, text, y) {
  document.font("Caveat").fontSize(12).fillColor(RED)
    .text(text, NOTE_X, y, { width: NOTE_WIDTH, lineGap: 1 });
}

function drawMarkedSection(document, section, analysis, heat) {
  const { normalized, lines } = buildWrappedLines(document, section.text, BODY_WIDTH, BODY_FONT_SIZE);
  const sectionMarks = analysis.marks.filter((mark) => mark.sectionId === section.id);
  const annotations = [];
  for (const mark of sectionMarks) {
    const sourceSpan = mark.placement?.status === "note_only"
      ? null
      : findSourceTextSpan(section.text, mark.quote);
    const quote = sourceSpan?.text.replace(/\s+/gu, " ").trim();
    const start = quote ? normalized.indexOf(quote) : -1;
    const note = mark.note?.[heat.toLowerCase()];
    const lineIndex = start < 0
      ? 0
      : Math.max(0, lines.findIndex((line) => start >= line.start && start < line.end));
    if (note) annotations.push({ note, lineIndex, mark: start < 0 ? null : { ...mark, start, end: start + quote.length } });
  }
  for (const sectionNote of (analysis.sectionNotes || []).filter((item) => item.sectionId === section.id)) {
    const note = sectionNote.note?.[heat.toLowerCase()];
    if (note) annotations.push({ note, lineIndex: 0, mark: null });
  }

  const heading = section.heading || "Resume";
  document.font("Newsreader").fontSize(13).fillColor(INK);
  const headingHeight = document.heightOfString(heading, { width: BODY_WIDTH });
  const firstLineNotes = annotations.filter((item) => item.lineIndex === 0);
  const firstNoteHeight = firstLineNotes.reduce((total, item) => total + noteHeight(document, item.note), 0);
  ensureSpace(document, headingHeight + Math.max(BODY_LINE_HEIGHT, firstNoteHeight) + 10);
  const headingY = document.y;
  document.text(heading, MARGIN, headingY, { width: BODY_WIDTH });
  document.y = headingY + headingHeight + 4;

  lines.forEach((line, lineIndex) => {
    const lineNotes = annotations.filter((item) => item.lineIndex === lineIndex);
    const notesHeight = lineNotes.reduce((total, item) => total + noteHeight(document, item.note), 0);
    ensureSpace(document, Math.max(BODY_LINE_HEIGHT, notesHeight) + 4);
    const lineY = document.y;
    document.font("Plex").fontSize(BODY_FONT_SIZE).fillColor(INK)
      .text(line.text, MARGIN, lineY, { lineBreak: false });

    for (const annotation of lineNotes) {
      const mark = annotation.mark;
      if (!mark) continue;
      const segmentStart = Math.max(line.start, mark.start);
      const segmentEnd = Math.min(line.end, mark.end);
      if (segmentEnd <= segmentStart) continue;
      drawMarkSegment(
        document,
        mark,
        MARGIN,
        lineY,
        normalized.slice(line.start, segmentStart),
        normalized.slice(segmentStart, segmentEnd),
      );
    }

    let noteY = lineY;
    for (const annotation of lineNotes) {
      drawSectionNote(document, annotation.note, noteY);
      noteY += noteHeight(document, annotation.note);
    }
    document.y = lineY + Math.max(BODY_LINE_HEIGHT, notesHeight) + 2;
  });
  document.y += 8;
}

function drawAnalysisDetails(document, analysis, jobDescriptionProvided) {
  addSectionTitle(document, "Key weaknesses");
  analysis.keyWeaknesses.forEach((item, index) => {
    addParagraph(document, `${index + 1}. ${item.title} — ${item.reason}`);
  });

  addSectionTitle(document, "Recommendations");
  analysis.recommendations.forEach((item) => {
    addParagraph(document, `${item.priority.toUpperCase()}: ${item.title} — ${item.why}`);
  });

  if (analysis.sentenceRewrites.length) {
    addSectionTitle(document, "Sentence rewrites");
    analysis.sentenceRewrites.forEach((rewrite) => {
      addParagraph(document, `Original: ${rewrite.original}`, { color: MUTED });
      addParagraph(document, `Suggested: ${rewrite.improved}`);
      addParagraph(document, `Why: ${rewrite.why}${rewrite.missingInfo.length ? ` Add only if true: ${rewrite.missingInfo.join("; ")}.` : ""}`);
    });
  }

  addSectionTitle(document, "Category scores");
  analysis.categories.forEach((category) => addParagraph(document, categoryText(category)));

  if (jobDescriptionProvided && analysis.jobMatch) {
    addSectionTitle(document, "Job match");
    addParagraph(document, `Match score: ${analysis.jobMatch.matchScore}/100`);
    addParagraph(document, `Found: ${analysis.jobMatch.found.join(", ") || "None identified."}`);
    addParagraph(document, `Not found: ${analysis.jobMatch.missing.join(", ") || "None identified."}`);
    addParagraph(document, analysis.jobMatch.advice);
  }
  addParagraph(document, "This AI assessment is feedback on the document, not a hiring decision or a prediction of employment.", {
    font: "Newsreader",
    size: 12,
    color: MUTED,
  });
}

export async function createPdfReport({ report, heat = "Medium" }) {
  const analysis = report.structuredResults || report.analysis;
  const sections = report.sections || [];
  const selectedHeat = ["Mild", "Medium", "Savage"].includes(heat) ? heat : "Medium";
  if (!analysis || sections.length === 0) throw new Error("Report data is incomplete.");

  const document = new PDFDocument({
    size: "LETTER",
    margins: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN },
    bufferPages: true,
    info: { Title: `Resume feedback — ${report.originalFilename}`, Author: "AI Resume Roaster" },
  });
  registerFonts(document);
  const chunks = [];
  document.on("data", (chunk) => chunks.push(chunk));
  const completed = once(document, "end").then(() => Buffer.concat(chunks));

  document.font("Newsreader").fontSize(24).fillColor(INK).text("The Night Desk", MARGIN, 52);
  document.font("Plex").fontSize(9).fillColor(MUTED)
    .text(report.originalFilename, MARGIN, 83, { width: 340 });
  drawScoreStamp(document, analysis.overallScore, analysis.scoreLabel);
  document.y = 158;
  if (report.extractionTruncated) {
    addParagraph(document, "This score reflects a partial text extract; missing sections were not assessed.", {
      size: 8,
      color: MUTED,
      width: 350,
    });
  }
  addSectionTitle(document, "Editor's summary");
  addParagraph(document, analysis.overallSummary);
  addSectionTitle(document, `${selectedHeat} roast`);
  addParagraph(document, analysis.roast[selectedHeat.toLowerCase()], { font: "Newsreader", size: 14 });
  if (analysis.positiveHighlights?.length) {
    addSectionTitle(document, "What is working");
    analysis.positiveHighlights.forEach((highlight) => addParagraph(document, `• ${highlight}`));
  }

  document.addPage();
  document.y = CONTENT_TOP;
  addSectionTitle(document, "Marked-up resume");
  addParagraph(document, "Resume text is re-typeset from the extracted content; the original page layout is not preserved.", {
    size: 8,
    color: MUTED,
  });
  if (report.extractionTruncated) {
    const capNotice = report.extractionCharacterLimit
      ? `Only the first ${report.extractionCharacterLimit.toLocaleString("en-US")} characters of extracted text were analyzed.`
      : "Only the beginning of the extracted text was analyzed.";
    addParagraph(document, capNotice, { size: 8, color: MUTED });
  }
  sections.forEach((section) => drawMarkedSection(document, section, analysis, selectedHeat));
  const orphanNotes = [
    ...analysis.marks.filter((mark) => !sections.some((section) => section.id === mark.sectionId))
      .map((mark) => mark.note?.[selectedHeat.toLowerCase()]),
    ...(analysis.sectionNotes || []).filter((note) => !sections.some((section) => section.id === note.sectionId))
      .map((note) => note.note?.[selectedHeat.toLowerCase()]),
  ].filter(Boolean);
  if (orphanNotes.length > 0) {
    addSectionTitle(document, "Notes without a matching resume section");
    orphanNotes.forEach((note) => addParagraph(document, note, { font: "Caveat", size: 12, color: RED }));
  }
  drawAnalysisDetails(document, analysis, report.jobDescriptionProvided);

  const pageRange = document.bufferedPageRange();
  for (let index = pageRange.start; index < pageRange.start + pageRange.count; index += 1) {
    document.switchToPage(index);
    document.font("Plex").fontSize(8).fillColor(MUTED)
      .text(`${index + 1} / ${pageRange.count}`, MARGIN, FOOTER_Y, {
        width: PAGE_WIDTH - MARGIN * 2,
        align: "right",
      });
  }
  document.end();
  return completed;
}
