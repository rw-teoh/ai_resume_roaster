import test from "node:test";
import assert from "node:assert/strict";
import { normalizeExtractedText, splitIntoSections } from "../src/services/resumeSections.js";

test("normalizes line endings and repeated blank lines while preserving paragraph breaks", () => {
  assert.equal(normalizeExtractedText(" SUMMARY  \r\n\r\n\r\n Engineer \t \r\n"), "SUMMARY\n\nEngineer");
});

test("splits recognized resume headings and retains preamble text", () => {
  const sections = splitIntoSections(
    "Jordan Applicant\njordan@example.test\n\nPROFESSIONAL SUMMARY\nProduct engineer with 5 years of experience.\n\nWORK EXPERIENCE\nEngineer at Example Co.\n\nTECHNICAL SKILLS\nJavaScript, React",
  );

  assert.deepEqual(sections.map(({ id, heading }) => ({ id, heading })), [
    { id: "other", heading: "OTHER" },
    { id: "summary", heading: "SUMMARY" },
    { id: "experience", heading: "EXPERIENCE" },
    { id: "skills", heading: "SKILLS" },
  ]);
  assert.match(sections[0].text, /Jordan Applicant/u);
  assert.match(sections[2].text, /Engineer at Example Co\./u);
});

test("falls back to a single Resume section when no known headings are present", () => {
  assert.deepEqual(splitIntoSections("Plain resume text"), [
    { id: "resume", heading: "Resume", text: "Plain resume text" },
  ]);
});

test("assigns unique ids when a section heading repeats", () => {
  const sections = splitIntoSections("SKILLS\nJavaScript\nSKILLS\nReact");
  assert.deepEqual(sections.map((section) => section.id), ["skills", "skills-2"]);
});
