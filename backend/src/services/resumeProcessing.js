import path from "node:path";
import { promisify } from "node:util";
import yauzl from "yauzl";
import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";
import { AppError } from "./errors.js";
import { normalizeExtractedText, splitIntoSections } from "./resumeSections.js";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_CHARACTERS = 7_000;
const MIN_MEANINGFUL_CHARACTERS = 200;
const MAX_DOCX_ENTRIES = 1_000;
const MAX_DOCX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
const yauzlFromBuffer = promisify(yauzl.fromBuffer);

export const resumeLimits = Object.freeze({
  maxFileBytes: MAX_FILE_BYTES,
  maxTextCharacters: MAX_TEXT_CHARACTERS,
  minMeaningfulCharacters: MIN_MEANINGFUL_CHARACTERS,
});

function fileExtension(originalName) {
  return path.extname(originalName).toLocaleLowerCase("en");
}

async function hasWordDocumentXml(buffer) {
  let zipFile;
  try {
    zipFile = await yauzlFromBuffer(buffer, { lazyEntries: true, autoClose: true, validateEntrySizes: true });
  } catch {
    return false;
  }

  return new Promise((resolve) => {
    let settled = false;
    let entryCount = 0;
    let uncompressedBytes = 0;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (result) zipFile.close();
      resolve(result);
    };

    zipFile.on("error", () => finish(false));
    zipFile.on("end", () => finish(false));
    zipFile.on("entry", (entry) => {
      entryCount += 1;
      uncompressedBytes += entry.uncompressedSize;
      if (entryCount > MAX_DOCX_ENTRIES || uncompressedBytes > MAX_DOCX_UNCOMPRESSED_BYTES) {
        finish("too-large");
      } else if (entry.fileName === "word/document.xml" && entry.uncompressedSize > 20 * 1024 * 1024) {
        finish("too-large");
      } else if (entry.fileName === "word/document.xml") {
        finish(true);
      } else {
        zipFile.readEntry();
      }
    });
    zipFile.readEntry();
  });
}

export async function validateResumeFile(file) {
  if (!file || !Buffer.isBuffer(file.buffer)) {
    throw new AppError(400, "FILE_REQUIRED", "Choose a PDF or DOCX resume to continue.");
  }
  if (file.buffer.length === 0) {
    throw new AppError(400, "EMPTY_FILE", "The uploaded file is empty or unreadable.");
  }
  if (file.buffer.length > MAX_FILE_BYTES) {
    throw new AppError(413, "FILE_TOO_LARGE", "The resume is larger than 10 MB. Choose a smaller file.");
  }

  const extension = fileExtension(file.originalname);
  const isPdf = file.buffer.subarray(0, 5).toString("ascii") === "%PDF-";
  const isZip = file.buffer.length >= 4
    && file.buffer[0] === 0x50
    && file.buffer[1] === 0x4b
    && file.buffer[2] === 0x03
    && file.buffer[3] === 0x04;

  if (extension === ".pdf" && isPdf) return "pdf";
  if (extension === ".docx" && isZip) {
    const inspection = await hasWordDocumentXml(file.buffer);
    if (inspection === true) return "docx";
    if (inspection === "too-large") {
      throw new AppError(413, "DOCX_ARCHIVE_TOO_LARGE", "This DOCX contains too much embedded data to process safely.");
    }
  }
  if (extension !== ".pdf" && extension !== ".docx") {
    throw new AppError(415, "UNSUPPORTED_FILE", "Unsupported file. Upload a PDF or DOCX resume.");
  }
  throw new AppError(415, "FILE_TYPE_MISMATCH", "The file contents do not match its PDF or DOCX extension.");
}

async function extractPdf(buffer) {
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    return result.text;
  } catch {
    throw new AppError(422, "UNREADABLE_PDF", "Could not read this PDF. It may be damaged or password-protected.");
  } finally {
    await parser.destroy();
  }
}

async function extractDocx(buffer) {
  try {
    const result = await mammoth.extractRawText({ buffer });
    return result.value;
  } catch {
    throw new AppError(422, "UNREADABLE_DOCX", "Could not read this DOCX file. It may be damaged or unsupported.");
  }
}

export async function processResumeFile(file) {
  const fileType = await validateResumeFile(file);
  const parsedText = fileType === "pdf"
    ? await extractPdf(file.buffer)
    : await extractDocx(file.buffer);
  const rawText = fileType === "pdf"
    ? parsedText.replace(/^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/gimu, "")
    : parsedText;
  const normalizedText = normalizeExtractedText(rawText);
  const extractedText = normalizedText.slice(0, MAX_TEXT_CHARACTERS);
  const meaningfulCharacters = extractedText.match(/[\p{L}\p{N}]/gu)?.length ?? 0;

  if (fileType === "pdf" && meaningfulCharacters === 0) {
    throw new AppError(
      422,
      "SCANNED_PDF_UNSUPPORTED",
      "This PDF appears to be scanned or image-only. Scanned PDFs are not supported because OCR is not available.",
    );
  }
  if (meaningfulCharacters < MIN_MEANINGFUL_CHARACTERS) {
    throw new AppError(
      422,
      "RESUME_TEXT_TOO_SHORT",
      "This resume contains fewer than 200 readable characters. Add more text or choose a text-based PDF or DOCX.",
    );
  }

  const sections = splitIntoSections(extractedText);
  const fullSourceSections = splitIntoSections(normalizedText);
  return {
    fileType,
    sections,
    fullSourceSections,
    extractedCharacterCount: extractedText.length,
    characterLimit: MAX_TEXT_CHARACTERS,
    meaningfulCharacterCount: meaningfulCharacters,
    truncated: normalizedText.length > MAX_TEXT_CHARACTERS,
    notices: normalizedText.length > MAX_TEXT_CHARACTERS
      ? [`Only the first ${MAX_TEXT_CHARACTERS.toLocaleString("en-US")} characters were used.`]
      : [],
  };
}

export function safeOriginalFilename(filename) {
  return (filename || "resume")
    .split(/[\\/]/u)
    .pop()
    .replace(/[\u0000-\u001f\u007f]/gu, "")
    .slice(0, 255);
}
