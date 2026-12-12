import assert from "node:assert/strict";
import { once } from "node:events";
import PDFDocument from "pdfkit";
import yazl from "yazl";
import test from "node:test";
import { processResumeFile, safeOriginalFilename, validateResumeFile } from "../src/services/resumeProcessing.js";

const resumeText = [
  "PROFESSIONAL SUMMARY",
  "Software engineer with experience building customer-facing web applications and improving internal workflows.",
  "WORK EXPERIENCE",
  "Developed and maintained product features using JavaScript, React, and Node.js while collaborating with design and product teams.",
  "Improved page performance and supported reliable releases through careful debugging, code review, and automated testing.",
  "EDUCATION",
  "Bachelor of Science in Computer Science from Example University.",
].join("\n");

async function createPdf(text) {
  const document = new PDFDocument();
  const chunks = [];
  document.on("data", (chunk) => chunks.push(chunk));
  const completed = once(document, "end").then(() => Buffer.concat(chunks));
  document.text(text, { width: 500 });
  document.end();
  return completed;
}

async function createDocx(text) {
  const xmlText = text
    .split("\n")
    .map((line) => `<w:p><w:r><w:t xml:space="preserve">${line}</w:t></w:r></w:p>`)
    .join("");
  const zip = new yazl.ZipFile();
  zip.addBuffer(
    Buffer.from(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${xmlText}<w:sectPr/></w:body></w:document>`),
    "word/document.xml",
  );
  zip.addBuffer(
    Buffer.from('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>'),
    "[Content_Types].xml",
  );
  const chunks = [];
  zip.outputStream.on("data", (chunk) => chunks.push(chunk));
  const completed = once(zip.outputStream, "end").then(() => Buffer.concat(chunks));
  zip.end();
  return completed;
}

test("validates file extension and PDF magic bytes together", async () => {
  await assert.rejects(
    validateResumeFile({ originalname: "resume.pdf", buffer: Buffer.from("not a PDF") }),
    { code: "FILE_TYPE_MISMATCH" },
  );
  await assert.rejects(
    validateResumeFile({ originalname: "resume.txt", buffer: Buffer.from("%PDF-1.4") }),
    { code: "UNSUPPORTED_FILE" },
  );
  assert.equal(
    await validateResumeFile({ originalname: "resume.pdf", buffer: Buffer.from("%PDF-1.4") }),
    "pdf",
  );
});

test("extracts PDF text, normalizes it, and splits it into sections", async () => {
  const file = {
    originalname: "resume.pdf",
    buffer: await createPdf(resumeText),
  };
  const result = await processResumeFile(file);

  assert.equal(result.fileType, "pdf");
  assert.ok(result.meaningfulCharacterCount >= 200);
  assert.deepEqual(result.sections.map((section) => section.id), ["summary", "experience", "education"]);
  assert.match(result.sections[1].text, /JavaScript, React, and Node\.js/u);
});

test("validates DOCX ZIP signature and required document entry, then extracts raw text", async () => {
  const file = {
    originalname: "resume.docx",
    buffer: await createDocx(resumeText),
  };
  const result = await processResumeFile(file);

  assert.equal(result.fileType, "docx");
  assert.deepEqual(result.sections.map((section) => section.id), ["summary", "experience", "education"]);
});

test("rejects scanned PDFs and resumes with fewer than 200 meaningful characters", async () => {
  await assert.rejects(
    processResumeFile({ originalname: "scanned.pdf", buffer: await createPdf("") }),
    { code: "SCANNED_PDF_UNSUPPORTED" },
  );
  await assert.rejects(
    processResumeFile({ originalname: "short.pdf", buffer: await createPdf("Short resume.") }),
    { code: "RESUME_TEXT_TOO_SHORT" },
  );
});

test("truncates analyzed text at 7,000 characters while retaining a private full-source copy for anchoring", async () => {
  const result = await processResumeFile({
    originalname: "long.pdf",
    buffer: await createPdf(`EXPERIENCE\n${"Built reliable software for internal users. ".repeat(800)}`),
  });

  assert.equal(result.truncated, true);
  assert.equal(result.extractedCharacterCount, 7_000);
  assert.equal(result.characterLimit, 7_000);
  assert.ok(result.fullSourceSections[0].text.length > result.sections[0].text.length);
  assert.deepEqual(result.notices, ["Only the first 7,000 characters were used."]);
});

test("sanitizes path components from user-supplied filenames", () => {
  assert.equal(safeOriginalFilename("C:\\fakepath\\resume.pdf"), "resume.pdf");
});
