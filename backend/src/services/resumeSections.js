const HEADING_ALIASES = new Map([
  ["SUMMARY", ["SUMMARY", "PROFESSIONAL SUMMARY", "PROFILE", "CAREER PROFILE", "OBJECTIVE", "PROFESSIONAL PROFILE"]],
  ["EXPERIENCE", ["EXPERIENCE", "WORK EXPERIENCE", "PROFESSIONAL EXPERIENCE", "EMPLOYMENT HISTORY", "WORK HISTORY"]],
  ["SKILLS", ["SKILLS", "TECHNICAL SKILLS", "CORE SKILLS", "CORE COMPETENCIES", "TECHNOLOGIES"]],
  ["EDUCATION", ["EDUCATION", "EDUCATION AND TRAINING", "ACADEMIC BACKGROUND"]],
  ["PROJECTS", ["PROJECTS", "SELECTED PROJECTS", "PERSONAL PROJECTS"]],
  ["CERTIFICATIONS", ["CERTIFICATIONS", "CERTIFICATES", "LICENSES", "LICENSES AND CERTIFICATIONS"]],
]);

const HEADING_TO_ID = new Map([
  ["SUMMARY", "summary"],
  ["EXPERIENCE", "experience"],
  ["SKILLS", "skills"],
  ["EDUCATION", "education"],
  ["PROJECTS", "projects"],
  ["CERTIFICATIONS", "certifications"],
]);

const ALIAS_LOOKUP = new Map(
  [...HEADING_ALIASES.entries()].flatMap(([heading, aliases]) => aliases.map((alias) => [alias, heading])),
);

function detectedHeading(line) {
  const normalized = line
    .replace(/^[\s#>*•-]+/u, "")
    .replace(/[:\s]+$/u, "")
    .replace(/\s+/gu, " ")
    .trim()
    .toLocaleUpperCase("en");

  if (!normalized || normalized.length > 64 || !/^[\p{L}\p{N} &/().,'-]+$/u.test(normalized)) {
    return null;
  }
  return ALIAS_LOOKUP.get(normalized) ?? null;
}

export function splitIntoSections(text) {
  const lines = text.split("\n");
  const sections = [];
  let current = null;
  let headingCount = 0;

  for (const line of lines) {
    const detected = detectedHeading(line);
    if (detected) {
      headingCount += 1;
      const baseId = HEADING_TO_ID.get(detected);
      const duplicateCount = sections.filter((section) => section.id === baseId).length;
      current = {
        id: duplicateCount ? `${baseId}-${duplicateCount + 1}` : baseId,
        heading: detected,
        text: [],
      };
      sections.push(current);
      continue;
    }

    if (!current) {
      current = { id: "other", heading: "OTHER", text: [] };
      sections.push(current);
    }
    current.text.push(line);
  }

  const normalizedSections = sections
    .map((section) => ({ ...section, text: section.text.join("\n").trim() }))
    .filter((section) => section.text.length > 0);

  if (headingCount === 0 || normalizedSections.length === 0) {
    return [{ id: "resume", heading: "Resume", text: text.trim() }];
  }
  return normalizedSections;
}

export function normalizeExtractedText(text) {
  return text
    .replace(/\u0000/gu, "")
    .replace(/\r\n?/gu, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v]+/gu, " ").trim())
    .reduce((lines, line) => {
      if (line || lines.at(-1) !== "") lines.push(line);
      return lines;
    }, [])
    .join("\n")
    .trim();
}
