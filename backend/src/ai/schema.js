import { z } from "zod";

const score = z.number().int().min(0).max(100);
const shortText = z.string().trim().min(1);
const heatNotes = z.object({
  mild: z.string().trim().max(90),
  medium: z.string().trim().max(90),
  savage: z.string().trim().max(90),
});
const jobMatchObjectSchema = z.object({
  matchScore: score,
  found: z.array(shortText).max(20),
  missing: z.array(shortText).max(20),
  advice: shortText,
});

export const categoryDefinitions = Object.freeze([
  { id: "experience", name: "Experience", weight: 0.30 },
  { id: "summary", name: "Summary", weight: 0.15 },
  { id: "skills", name: "Skills", weight: 0.15 },
  { id: "education", name: "Education", weight: 0.10 },
  { id: "grammar", name: "Grammar", weight: 0.10 },
  { id: "ats", name: "ATS compatibility", weight: 0.10 },
  { id: "readability", name: "Readability", weight: 0.10 },
]);

const categorySchema = z.object({
  id: z.enum(categoryDefinitions.map(({ id }) => id)),
  name: shortText,
  status: z.enum(["scored", "not_enough_information"]),
  score: score.nullable(),
  explanation: z.string().trim().max(500),
  weaknesses: z.array(z.string().trim().min(1).max(300)).max(2),
  suggestions: z.array(z.string().trim().min(1).max(300)).max(2),
}).refine(
  (category) => (category.status === "scored") === (category.score !== null),
  { message: "Category status and score must agree." },
);

export const aiAnalysisSchema = z.object({
  schemaVersion: z.literal(1),
  overallScore: score,
  overallSummary: z.string().trim().min(1).max(300),
  roast: z.object({
    mild: z.string().trim().min(1).max(220),
    medium: z.string().trim().min(1).max(220),
    savage: z.string().trim().min(1).max(220),
  }),
  categories: z.array(categorySchema).length(7),
  keyWeaknesses: z.array(z.object({
    title: shortText.max(120),
    reason: shortText.max(220),
    quote: z.string().trim().max(300).optional(),
  })).min(3).max(5),
  recommendations: z.array(z.object({
    title: shortText.max(120),
    why: shortText.max(220),
    priority: z.enum(["high", "medium", "low"]),
  })).min(4).max(6),
  sentenceRewrites: z.array(z.object({
    original: shortText.max(300),
    problem: shortText.max(220),
    improved: shortText.max(300),
    why: shortText.max(220),
    missingInfo: z.array(z.string().trim().min(1).max(160)).max(5),
  })).max(5),
  positiveHighlights: z.array(shortText.max(220)).min(1).max(4),
  marks: z.array(z.object({
    sectionId: shortText.max(80),
    quote: z.string().trim().min(1).max(300),
    type: z.enum(["circle", "strike", "squiggle"]),
    note: heatNotes,
  })).max(8),
  sectionNotes: z.array(z.object({
    sectionId: shortText.max(80),
    note: heatNotes,
  })).max(8),
  jobMatch: jobMatchObjectSchema.nullable(),
}).superRefine((analysis, context) => {
  if (analysis.marks.length + analysis.sectionNotes.length > 8) {
    context.addIssue({
      code: "custom",
      path: ["sectionNotes"],
      message: "Marks and section notes must total no more than eight.",
    });
  }
  const ids = analysis.categories.map(({ id }) => id);
  if (new Set(ids).size !== categoryDefinitions.length
      || categoryDefinitions.some(({ id }) => !ids.includes(id))) {
    context.addIssue({ code: "custom", path: ["categories"], message: "All seven category ids must be present exactly once." });
  }
  for (const category of analysis.categories) {
    const expected = categoryDefinitions.find(({ id }) => id === category.id);
    if (category.name !== expected.name) {
      context.addIssue({ code: "custom", path: ["categories"], message: `Category ${category.id} must use the name "${expected.name}".` });
    }
  }
});

function record(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function boundedText(value, maximum) {
  return typeof value === "string" ? value.trim().slice(0, maximum).trim() : value;
}

function numberValue(value) {
  if (typeof value === "number") return value;
  if (typeof value === "string" && /^-?\d+(?:\.\d+)?$/u.test(value.trim())) {
    return Number(value.trim());
  }
  return value;
}

function stringList(value, maximumItems, maximumLength) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => typeof item === "string")
    .map((item) => boundedText(item, maximumLength))
    .filter(Boolean)
    .slice(0, maximumItems);
}

function validOptionalItems(value, maximumItems, normalize, itemSchema) {
  if (!Array.isArray(value)) return { items: [], dropped: 0 };
  const items = [];
  let dropped = Math.max(0, value.length - maximumItems);
  for (const item of value.slice(0, maximumItems)) {
    const parsed = itemSchema.safeParse(normalize(item));
    if (parsed.success) items.push(parsed.data);
    else dropped += 1;
  }
  return { items, dropped };
}

const weaknessSchema = aiAnalysisSchema.shape.keyWeaknesses.element;
const recommendationSchema = aiAnalysisSchema.shape.recommendations.element;
const rewriteSchema = aiAnalysisSchema.shape.sentenceRewrites.element;
const markSchema = aiAnalysisSchema.shape.marks.element;
const sectionNoteSchema = aiAnalysisSchema.shape.sectionNotes.element;

export function normalizeAiAnalysisOutput(input) {
  const source = record(input);
  const roast = record(source.roast);
  const rawCategories = Array.isArray(source.categories) ? source.categories : [];
  const categories = rawCategories.map((rawCategory) => {
    const category = record(rawCategory);
    const definition = categoryDefinitions.find(({ id }) => id === category.id);
    const scoreValue = category.score === null ? null : numberValue(category.score);
    const status = category.status === "scored" || category.status === "not_enough_information"
      ? category.status
      : scoreValue === null ? "not_enough_information" : "scored";
    return {
      id: category.id,
      name: definition?.name ?? boundedText(category.name, 80),
      status,
      score: scoreValue,
      explanation: typeof category.explanation === "string" ? boundedText(category.explanation, 500) : "",
      weaknesses: stringList(category.weaknesses, 2, 300),
      suggestions: stringList(category.suggestions, 2, 300),
    };
  });

  const keyWeaknesses = validOptionalItems(source.keyWeaknesses, 5, (item) => {
    const value = record(item);
    return {
      title: boundedText(value.title, 120),
      reason: boundedText(value.reason, 220),
      ...(typeof value.quote === "string" ? { quote: boundedText(value.quote, 300) } : {}),
    };
  }, weaknessSchema);
  const recommendations = validOptionalItems(source.recommendations, 6, (item) => {
    const value = record(item);
    return {
      title: boundedText(value.title, 120),
      why: boundedText(value.why, 220),
      priority: value.priority,
    };
  }, recommendationSchema);
  const sentenceRewrites = validOptionalItems(source.sentenceRewrites, 5, (item) => {
    const value = record(item);
    return {
      original: boundedText(value.original, 300),
      problem: boundedText(value.problem, 220),
      improved: boundedText(value.improved, 300),
      why: boundedText(value.why, 220),
      missingInfo: stringList(value.missingInfo, 5, 160),
    };
  }, rewriteSchema);
  const positiveHighlights = stringList(source.positiveHighlights, 4, 220);
  const marks = validOptionalItems(source.marks, 4, (item) => {
    const value = record(item);
    const note = record(value.note);
    return {
      sectionId: boundedText(value.sectionId, 80),
      quote: boundedText(value.quote, 300),
      type: value.type,
      note: {
        mild: boundedText(note.mild, 90),
        medium: boundedText(note.medium, 90),
        savage: boundedText(note.savage, 90),
      },
    };
  }, markSchema);
  const sectionNotes = validOptionalItems(source.sectionNotes, 4, (item) => {
    const value = record(item);
    const note = record(value.note);
    return {
      sectionId: boundedText(value.sectionId, 80),
      note: {
        mild: boundedText(note.mild, 90),
        medium: boundedText(note.medium, 90),
        savage: boundedText(note.savage, 90),
      },
    };
  }, sectionNoteSchema);
  const rawJobMatch = record(source.jobMatch);
  const rawMatch = source.jobMatch === null || source.jobMatch === undefined
    ? null
    : {
      matchScore: numberValue(rawJobMatch.matchScore),
      found: stringList(rawJobMatch.found, 20, 120),
      missing: stringList(rawJobMatch.missing, 20, 120),
      advice: boundedText(rawJobMatch.advice, 220),
    };
  const parsedJobMatch = aiAnalysisSchema.shape.jobMatch.safeParse(rawMatch);
  const jobMatch = parsedJobMatch.success ? parsedJobMatch.data : null;

  return {
    value: {
      schemaVersion: source.schemaVersion ?? 1,
      overallScore: numberValue(source.overallScore),
      overallSummary: boundedText(source.overallSummary, 300),
      roast: {
        mild: boundedText(roast.mild, 220),
        medium: boundedText(roast.medium, 220),
        savage: boundedText(roast.savage, 220),
      },
      categories,
      keyWeaknesses: keyWeaknesses.items,
      recommendations: recommendations.items,
      sentenceRewrites: sentenceRewrites.items,
      positiveHighlights,
      marks: marks.items,
      sectionNotes: sectionNotes.items,
      jobMatch,
    },
    dropped: {
      keyWeaknesses: keyWeaknesses.dropped,
      recommendations: recommendations.dropped,
      sentenceRewrites: sentenceRewrites.dropped,
      marks: marks.dropped,
      sectionNotes: sectionNotes.dropped,
    },
  };
}

export function recomputeOverallScore(categories) {
  const scored = categoryDefinitions.flatMap((definition) => {
    const category = categories.find(({ id }) => id === definition.id);
    return category?.status === "scored" && category.score !== null
      ? [{ score: category.score, weight: definition.weight }]
      : [];
  });
  if (scored.length === 0) return null;
  const weightTotal = scored.reduce((sum, item) => sum + item.weight, 0);
  return Math.round(scored.reduce((sum, item) => sum + item.score * item.weight, 0) / weightTotal);
}

export function scoreLabelFor(scoreValue) {
  if (scoreValue < 40) return "NEEDS A REWRITE";
  if (scoreValue < 60) return "NEEDS REVISION";
  if (scoreValue < 75) return "GETTING THERE";
  if (scoreValue < 90) return "STRONG";
  return "SHARP";
}

export function toProviderJsonSchema({ requireJobMatch = false } = {}) {
  const analysisSchema = requireJobMatch
    ? aiAnalysisSchema.safeExtend({ jobMatch: jobMatchObjectSchema })
    : aiAnalysisSchema;
  const { $schema: _dialect, ...providerSchema } = z.toJSONSchema(analysisSchema);
  return providerSchema;
}
