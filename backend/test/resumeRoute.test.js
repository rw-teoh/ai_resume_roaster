import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import PDFDocument from "pdfkit";
import request from "supertest";
import test from "node:test";
import app from "../app.js";
import { createResumeRouter } from "../routes/resumes.js";
import { AppError } from "../src/services/errors.js";

async function createPdf(text) {
  const document = new PDFDocument();
  const chunks = [];
  document.on("data", (chunk) => chunks.push(chunk));
  const completed = once(document, "end").then(() => Buffer.concat(chunks));
  document.text(text, { width: 500 });
  document.end();
  return completed;
}

test("extract endpoint returns a specific missing-file error", async () => {
  const response = await request(app).post("/api/resumes/extract");
  assert.equal(response.status, 400);
  assert.equal(response.body.code, "FILE_REQUIRED");
});

test("extract endpoint rejects unsupported extensions before parsing", async () => {
  const response = await request(app)
    .post("/api/resumes/extract")
    .attach("file", Buffer.from("data"), { filename: "resume.txt", contentType: "text/plain" });
  assert.equal(response.status, 415);
  assert.equal(response.body.code, "UNSUPPORTED_FILE");
});

test("extract endpoint returns sections without claiming analysis or persistence", async () => {
  const content = [
    "SUMMARY",
    "Software engineer with over five years of experience creating useful and reliable products for customers.",
    "EXPERIENCE",
    "Designed and built web application features with JavaScript and React, partnering with product and design teams.",
    "Maintained APIs and wrote tests to improve the reliability of the release process and reduce repeated defects.",
  ].join("\n");
  const response = await request(app)
    .post("/api/resumes/extract")
    .attach("file", await createPdf(content), { filename: "resume.pdf", contentType: "application/pdf" });

  assert.equal(response.status, 200);
  assert.deepEqual(response.body.extraction.sections.map((section) => section.id), ["summary", "experience"]);
  assert.equal(response.body.extraction.fullSourceSections, undefined);
  assert.match(response.body.notice, /does not analyze, save/u);
});

test("analysis endpoint requires provider consent before processing", async () => {
  const response = await request(app)
    .post("/api/resumes/analyze")
    .attach("file", Buffer.from("data"), { filename: "resume.pdf", contentType: "application/pdf" });

  assert.equal(response.status, 400);
  assert.equal(response.body.code, "AI_CONSENT_REQUIRED");
});

test("analysis endpoint limits a single IP to ten requests per minute", async () => {
  const rateLimitApp = express();
  rateLimitApp.set("trust proxy", 1);
  rateLimitApp.use("/api/resumes", createResumeRouter(null));
  rateLimitApp.use((error, _request, response, _next) => {
    const status = error instanceof AppError ? error.status : 500;
    response.status(status).json({ code: error.code || "INTERNAL_ERROR", error: error.message });
  });
  const ip = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const response = await request(rateLimitApp)
      .post("/api/resumes/analyze")
      .set("X-Forwarded-For", ip);
    assert.equal(response.status, 400);
    assert.equal(response.body.code, "FILE_REQUIRED");
  }
  const limited = await request(rateLimitApp)
    .post("/api/resumes/analyze")
    .set("X-Forwarded-For", ip);
  assert.equal(limited.status, 429);
  assert.equal(limited.body.code, "ANALYZE_RATE_LIMIT");
});

test("AI info identifies the configured provider and data disclosure", async () => {
  const configuredProvider = process.env.AI_PROVIDER;
  delete process.env.AI_PROVIDER;
  try {
    const response = await request(app).get("/api/resumes/ai-info");
    assert.equal(response.status, 200);
    assert.equal(response.body.providerName, "Google Gemini");
    assert.match(response.body.disclosure, /resume text is sent to Google Gemini/u);
    assert.equal(Object.keys(response.body).includes("apiKey"), false);
  } finally {
    if (configuredProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = configuredProvider;
  }
});
