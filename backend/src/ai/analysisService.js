import { AppError } from "../services/errors.js";
import {
  classifyProviderError,
  createAnalysisDiagnostic,
  createProviderDiagnostic,
} from "./providerDiagnostics.js";
import {
  analysisRepairSystemPrompt,
  analysisSystemPrompt,
  makeAnalysisPayload,
  makeRepairPayload,
} from "./prompts/analysis.js";
import { findBestSourceTextMatch, findSourceTextSpan } from "./textAnchoring.js";
import {
  aiAnalysisSchema,
  normalizeAiAnalysisOutput,
  recomputeOverallScore,
  scoreLabelFor,
  toProviderJsonSchema,
} from "./schema.js";
import { getConfiguredProvider } from "./providers.js";

const MAX_JOB_DESCRIPTION_CHARACTERS = 6_000;
const MAX_ANALYSIS_ATTEMPTS = 2;
const MAX_PROVIDER_ATTEMPTS = 3;
const TRANSIENT_BACKOFF_MS = [300, 900];

export const analysisLimits = Object.freeze({
  maxJobDescriptionCharacters: MAX_JOB_DESCRIPTION_CHARACTERS,
  timeoutMs: 60_000,
});

function providerResponseDetails(response) {
  if (typeof response === "string") return { text: response, metadata: {} };
  if (!response || typeof response !== "object") return { text: "", metadata: {} };
  return {
    text: typeof response.text === "string" ? response.text : "",
    metadata: {
      httpStatus: response.httpStatus ?? null,
      finishReason: response.finishReason ?? null,
      promptTokens: response.promptTokens ?? null,
      completionTokens: response.completionTokens ?? null,
    },
  };
}

function malformedOutputMessage(diagnostic) {
  if (diagnostic.jsonTruncated) {
    return "Truncated reply: the provider ended its response before complete JSON was produced.";
  }
  const firstError = diagnostic.validationErrors[0];
  if (firstError?.rule.startsWith("invalid type")) {
    return `Invalid field: ${firstError.path} has an unusable value.`;
  }
  return "Schema mismatch: the provider response did not contain usable required analysis fields.";
}

export function redactPersonalInformation(text) {
  return text
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu, "[REDACTED EMAIL]")
    .replace(/(?<!\w)(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}(?!\w)/gu, "[REDACTED PHONE]")
    .replace(/\b\d{1,6}\s+(?:[A-Z0-9.'-]+\s+){0,5}(?:street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|court|ct|way|place|pl)\b[^\n]*/giu, "[REDACTED STREET ADDRESS]");
}

function sanitizeSections(sections, redact) {
  return sections.map((section) => ({
    ...section,
    text: redact ? redactPersonalInformation(section.text) : section.text,
  }));
}

function sanitizeProfileContext(profileContext, redact) {
  if (!profileContext || typeof profileContext !== "object") return null;
  const fields = ["roleType", "industry", "experienceLevel", "targetRole", "country"];
  const result = {};
  for (const field of fields) {
    const value = profileContext[field];
    if (typeof value !== "string" || !value.trim()) continue;
    const text = value.trim().slice(0, 100);
    result[field] = redact ? redactPersonalInformation(text) : text;
  }
  return Object.keys(result).length ? result : null;
}

function numericClaims(text) {
  return [...text.matchAll(/(?<![\p{L}\p{N}])\d+(?:[.,]\d+)?(?:\s?%|\+)?/gu)]
    .map(([value]) => value.replace(/\s+/gu, "").toLowerCase());
}

function sourcePhraseCandidates(sections) {
  const candidates = [];
  for (const section of sections) {
    for (const line of section.text.split("\n")) {
      const words = [...line.matchAll(/\S+/gu)];
      for (let start = 0; start < words.length; start += 2) {
        let end = Math.min(start + 2, words.length);
        let quote = line.slice(words[start].index, words[end - 1].index + words[end - 1][0].length).trim();
        if (start + 1 >= words.length && quote.length < 5) continue;
        if (quote.length < 8 && end < words.length) {
          end += 1;
          quote = line.slice(words[start].index, words[end - 1].index + words[end - 1][0].length).trim();
        }
        if (quote.length >= 5 && /[\p{L}\p{N}]{3}/u.test(quote)
            && !/[@]|https?:\/\/|www\./iu.test(quote)) {
          candidates.push({ sectionId: section.id, quote, method: "source_phrase", exact: true });
        }
      }
    }
  }
  return candidates;
}

function sourceSpanForMark(section, mark) {
  const match = findBestSourceTextMatch(section.text, mark.quote);
  return match && findSourceTextSpan(section.text, match.text);
}

function markOverlaps(marks, section, span, skipIndex = -1) {
  return marks.some((mark, index) => {
    if (index === skipIndex || mark.sectionId !== section.id || mark.placement?.status === "note_only") return false;
    const otherSpan = sourceSpanForMark(section, mark);
    return otherSpan && span.start < otherSpan.end && span.end > otherSpan.start;
  });
}

function candidateMatch(candidate, sections, marks) {
  const orderedSections = [
    ...sections.filter((section) => section.id === candidate.sectionId),
    ...sections.filter((section) => section.id !== candidate.sectionId),
  ];
  for (const section of orderedSections) {
    const match = candidate.exact
      ? findSourceTextSpan(section.text, candidate.quote)
      : findBestSourceTextMatch(section.text, candidate.quote);
    const span = match && findSourceTextSpan(section.text, match.text);
    if (!span || markOverlaps(marks, section, span)) continue;
    return { section, span, method: candidate.method };
  }
  return null;
}

function fallbackNote(weakness) {
  const title = weakness?.title || "Resume evidence";
  const reason = weakness?.reason || "Add a specific example to support this point.";
  return {
    mild: `Consider: ${title}`.slice(0, 90),
    medium: reason.slice(0, 90),
    savage: `Start here: ${title}`.slice(0, 90),
  };
}

function verifyAnalysisAnchors(analysis, sections, fullSourceSections, jobDescription) {
  const sectionById = new Map(sections.map((section) => [section.id, section]));
  const attemptedReasons = { quote_not_found: 0, section_not_found: 0, outside_text_cap: 0 };
  const marks = analysis.marks.map((mark) => {
    const preferredSection = sectionById.get(mark.sectionId);
    const preferredMatch = preferredSection && findBestSourceTextMatch(preferredSection.text, mark.quote);
    if (preferredMatch) {
      return {
        ...mark,
        quote: preferredMatch.text,
        placement: { status: "placed", method: preferredMatch.method },
      };
    }

    for (const section of sections) {
      if (section.id === mark.sectionId) continue;
      const match = findBestSourceTextMatch(section.text, mark.quote);
      if (!match) continue;
      return {
        ...mark,
        sectionId: section.id,
        quote: match.text,
        placement: { status: "placed", method: match.method },
      };
    }

    for (const section of fullSourceSections) {
      const match = findSourceTextSpan(section.text, mark.quote);
      if (!match || sectionById.has(section.id) && findSourceTextSpan(sectionById.get(section.id).text, mark.quote)) continue;
      attemptedReasons.outside_text_cap += 1;
      return {
        ...mark,
        sectionId: section.id,
        placement: { status: "note_only", reason: "outside_text_cap" },
      };
    }

    const reason = preferredSection ? "quote_not_found" : "section_not_found";
    attemptedReasons[reason] += 1;
    return {
      ...mark,
      placement: { status: "note_only", reason },
    };
  });
  const sourceNumbers = new Set(sections.flatMap((section) => numericClaims(section.text)));
  const rewrites = analysis.sentenceRewrites.filter((rewrite) => {
    const sourceAnchored = sections.some((section) => findSourceTextSpan(section.text, rewrite.original));
    return sourceAnchored && numericClaims(rewrite.improved).every((number) => sourceNumbers.has(number));
  });
  if (rewrites.length < analysis.sentenceRewrites.length) {
    console.warn("Dropped sentence rewrites that added unsupported numbers or were not anchored to source text.", {
      count: analysis.sentenceRewrites.length - rewrites.length,
    });
  }

  const fallbackMethods = { rewrite_original: 0, weakness_quote: 0, source_phrase: 0 };
  const evidenceCandidates = [
    ...rewrites.map((rewrite) => ({
      quote: rewrite.original,
      sectionId: sections.find((section) => findSourceTextSpan(section.text, rewrite.original))?.id,
      method: "rewrite_original",
      exact: true,
    })),
    ...analysis.keyWeaknesses.flatMap((weakness, index) => (
      weakness.quote
        ? [{ quote: weakness.quote, sectionId: null, weaknessIndex: index, method: "weakness_quote" }]
        : []
    )),
  ];
  for (let index = 0; index < marks.length; index += 1) {
    const mark = marks[index];
    if (mark.placement?.status !== "note_only") continue;
    for (const candidate of evidenceCandidates) {
      const match = candidateMatch(candidate, sections, marks);
      if (!match) continue;
      marks[index] = {
        ...mark,
        sectionId: match.section.id,
        quote: match.span.text,
        placement: { status: "placed", method: match.method },
      };
      fallbackMethods[match.method] += 1;
      break;
    }
  }

  const sectionNotes = analysis.sectionNotes.filter((note) => sectionById.has(note.sectionId));
  const phraseCandidates = sourcePhraseCandidates(sections);
  const generalCandidates = [
    ...evidenceCandidates,
    ...phraseCandidates,
  ];
  const placedCount = () => marks.filter((mark) => mark.placement?.status !== "note_only").length;
  const addFallbackMark = (candidate, note) => {
    const match = candidateMatch(candidate, sections, marks);
    if (!match || marks.length >= 8) return false;
    marks.push({
      sectionId: match.section.id,
      quote: match.span.text,
      type: ["circle", "squiggle", "strike"][marks.length % 3],
      note,
      placement: { status: "placed", method: match.method },
    });
    fallbackMethods[match.method] += 1;
    return true;
  };
  const shrinkExistingMark = () => {
    for (let markIndex = 0; markIndex < marks.length; markIndex += 1) {
      const mark = marks[markIndex];
      if (mark.placement?.status === "note_only") continue;
      const section = sectionById.get(mark.sectionId);
      const currentSpan = section && sourceSpanForMark(section, mark);
      if (!section || !currentSpan) continue;
      for (const candidate of phraseCandidates) {
        if (candidate.sectionId !== section.id) continue;
        const span = findSourceTextSpan(section.text, candidate.quote);
        if (!span || span.end - span.start >= currentSpan.end - currentSpan.start
            || span.start < currentSpan.start || span.end > currentSpan.end
            || markOverlaps(marks, section, span, markIndex)) continue;
        marks[markIndex] = {
          ...mark,
          quote: span.text,
          placement: { status: "placed", method: "source_phrase" },
        };
        fallbackMethods.source_phrase += 1;
        return true;
      }
    }
    return false;
  };

  for (let index = sectionNotes.length - 1; placedCount() < 3 && index >= 0; index -= 1) {
    const sectionNote = sectionNotes[index];
    const candidates = phraseCandidates.filter((item) => item.sectionId === sectionNote.sectionId);
    if (candidates.some((candidate) => addFallbackMark(candidate, sectionNote.note))) {
      sectionNotes.splice(index, 1);
    }
  }

  for (let index = 0; placedCount() < 3 && index < analysis.keyWeaknesses.length;) {
    const weakness = analysis.keyWeaknesses[index];
    const candidate = generalCandidates.find((item) => candidateMatch(item, sections, marks));
    if (candidate && addFallbackMark(candidate, fallbackNote(weakness))) continue;
    if (shrinkExistingMark()) continue;
    index += 1;
  }
  if (placedCount() < 3) {
    for (const candidate of generalCandidates) {
      if (placedCount() >= 3) break;
      addFallbackMark(candidate, fallbackNote(analysis.keyWeaknesses[0]));
    }
  }

  const finalNotes = sectionNotes.slice(0, Math.max(0, 8 - marks.length));
  const reasons = { quote_not_found: 0, section_not_found: 0, outside_text_cap: 0 };
  for (const mark of marks) {
    if (mark.placement?.status === "note_only") reasons[mark.placement.reason] += 1;
  }
  const markPlacement = {
    returned: analysis.marks.length,
    total: marks.length,
    placed: placedCount(),
    noteOnly: marks.length - placedCount(),
    reasons,
    attemptedReasons,
    fallbackInk: fallbackMethods,
  };
  if (markPlacement.noteOnly > 0) {
    console.warn("Resume mark placement left some notes without ink.", markPlacement);
  }

  return {
    ...analysis,
    marks,
    markPlacement,
    sectionNotes: finalNotes,
    sentenceRewrites: rewrites,
    jobMatch: jobDescription ? analysis.jobMatch : null,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callProviderWithRetry(provider, request) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const timeoutSignal = AbortSignal.timeout(analysisLimits.timeoutMs);
      const signal = request.signal
        ? AbortSignal.any([request.signal, timeoutSignal])
        : timeoutSignal;
      return await provider.analyze({ ...request, signal });
    } catch (error) {
      const status = Number(error?.status || error?.statusCode);
      const transient = status >= 500 || error?.name === "TimeoutError";
      if (transient && attempt < MAX_PROVIDER_ATTEMPTS - 1) {
        await sleep(TRANSIENT_BACKOFF_MS[attempt]);
        continue;
      }
      const classified = classifyProviderError(error);
      classified.providerDiagnostic = createProviderDiagnostic(error, { provider, request });
      throw classified;
    }
  }
}

export async function analyzeResume({
  sections,
  fullSourceSections = sections,
  jobDescription = "",
  truncated = false,
  redactPersonalInfo = true,
  profileContext = null,
  provider = getConfiguredProvider(),
  signal,
}) {
  if (!Array.isArray(sections) || sections.length === 0) {
    throw new AppError(400, "RESUME_SECTIONS_REQUIRED", "Extract a resume before requesting an analysis.");
  }
  if (typeof jobDescription !== "string" || jobDescription.length > MAX_JOB_DESCRIPTION_CHARACTERS) {
    throw new AppError(400, "JOB_DESCRIPTION_TOO_LONG", "The job description must be 6,000 characters or fewer.");
  }

  const aiSections = sanitizeSections(sections, redactPersonalInfo);
  const aiJobDescription = redactPersonalInfo ? redactPersonalInformation(jobDescription) : jobDescription;
  const aiProfileContext = sanitizeProfileContext(profileContext, redactPersonalInfo);
  const jsonSchema = toProviderJsonSchema({ requireJobMatch: Boolean(jobDescription) });
  let repairData = null;
  let priorResponse = "";
  let lastOutputDiagnostic = null;

  for (let attempt = 0; attempt < MAX_ANALYSIS_ATTEMPTS; attempt += 1) {
    const systemPrompt = attempt > 0 ? analysisRepairSystemPrompt : analysisSystemPrompt;
    const userPayload = repairData
      ? makeRepairPayload(repairData.previousResponse, repairData.validationErrors)
      : makeAnalysisPayload({
        sections: aiSections,
        jobDescription: aiJobDescription || null,
        resumeTruncated: truncated,
        profileContext: aiProfileContext,
      });

    let providerOutput;
    try {
      providerOutput = await callProviderWithRetry(provider, {
        systemPrompt,
        userPayload,
        jsonSchema,
        isRepair: attempt > 0,
        signal,
      });
    } catch (error) {
      if (lastOutputDiagnostic && error?.providerDiagnostic) {
        const repairDiagnostic = error.providerDiagnostic;
        error.providerDiagnostic = {
          ...lastOutputDiagnostic,
          requestTokensApprox: repairDiagnostic.requestTokensApprox,
          validationResponseRequestTokensApprox: lastOutputDiagnostic.requestTokensApprox,
          repairProviderError: repairDiagnostic.providerError || null,
        };
      }
      throw error;
    }
    const { text: responseText, metadata: responseMetadata } = providerResponseDetails(providerOutput);

    try {
      const parsed = JSON.parse(responseText);
      const { value: normalized, dropped } = normalizeAiAnalysisOutput(parsed);
      if (Object.values(dropped).some((count) => count > 0)) {
        console.warn("Dropped invalid optional AI output items.", dropped);
      }
      const validated = aiAnalysisSchema.parse(normalized);
      const expectedScore = recomputeOverallScore(validated.categories);
      if (expectedScore === null) {
        const error = new Error("At least one category must have a usable score.");
        error.validationIssues = [{ path: ["categories"], code: "custom" }];
        throw error;
      }
      if (Math.abs(validated.overallScore - expectedScore) > 8) {
        const error = new Error("The provider overall score differs too much from the weighted category score.");
        error.validationIssues = [{ path: ["overallScore"], code: "custom" }];
        throw error;
      }
      if (jobDescription && !validated.jobMatch) {
        const error = new Error("Job matching details are required when a job description is supplied.");
        error.validationIssues = [{ path: ["jobMatch"], code: "custom" }];
        throw error;
      }
      const anchored = verifyAnalysisAnchors(validated, sections, fullSourceSections, jobDescription);
      return {
        ...anchored,
        overallScore: expectedScore,
        scoreLabel: scoreLabelFor(expectedScore),
        provider: provider.name,
        model: provider.model,
      };
    } catch (error) {
      const issueList = Array.isArray(error?.issues)
        ? error.issues
        : Array.isArray(error?.validationIssues) ? error.validationIssues : [];
      const diagnostic = createAnalysisDiagnostic({
        provider,
        request: { systemPrompt, userPayload, jsonSchema },
        response: responseMetadata,
        responseText,
        issues: issueList,
        parseFailed: error instanceof SyntaxError,
      });
      if (attempt === MAX_ANALYSIS_ATTEMPTS - 1) {
        throw new AppError(502, "AI_MALFORMED_OUTPUT", malformedOutputMessage(diagnostic), {
          providerDiagnostic: diagnostic,
        });
      }
      priorResponse = responseText;
      const issueSummary = diagnostic.validationErrors
        .map((issue) => `${issue.path}: ${issue.rule}`)
        .join("; ") || "output: invalid JSON";
      repairData = {
        previousResponse: responseText,
        validationErrors: issueSummary,
      };
      lastOutputDiagnostic = diagnostic;
    }
  }

  throw new AppError(502, "AI_MALFORMED_OUTPUT", `Schema mismatch: ${priorResponse ? "the repaired response was unusable." : "the provider response was unusable."}`);
}
