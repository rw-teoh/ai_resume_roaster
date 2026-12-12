import "dotenv/config";
import { analyzeResume } from "../src/ai/analysisService.js";
import {
  createAnalysisDiagnostic,
  createConfigurationDiagnostic,
  createProviderDiagnostic,
} from "../src/ai/providerDiagnostics.js";
import { getConfiguredProvider } from "../src/ai/providers.js";
import {
  aiAnalysisSchema,
  normalizeAiAnalysisOutput,
  recomputeOverallScore,
} from "../src/ai/schema.js";

const debug = process.argv.includes("--debug");
const sampleSections = [
  {
    id: "summary",
    heading: "SUMMARY",
    text: "Software developer focused on reliable web applications, clear documentation, and thoughtful collaboration. Interested in building accessible tools that make routine work easier.",
  },
  {
    id: "experience",
    heading: "EXPERIENCE",
    text: "Software Developer, Sample Workshop\nBuilt a scheduling interface using JavaScript and React for an internal team. Added input validation and documented common workflows. Worked with a designer and two developers to review changes before release.",
  },
  {
    id: "skills",
    heading: "SKILLS",
    text: "JavaScript, React, HTML, CSS, accessibility testing, documentation, code review.",
  },
];

let diagnostic;
let latestProviderResponse = null;
let latestRequest = null;
let activeProvider = null;
try {
  const configuredProvider = getConfiguredProvider();
  activeProvider = configuredProvider;
  let provider = configuredProvider;
  if (debug) {
    provider = {
      name: configuredProvider.name,
      model: configuredProvider.model,
      async analyze(request) {
        try {
          const response = await configuredProvider.analyze(request);
          latestProviderResponse = response;
          latestRequest = request;
          return response;
        } catch (error) {
          diagnostic = createProviderDiagnostic(error, {
            provider: configuredProvider,
            request,
            sensitiveValues: sampleSections.map((section) => section.text),
          });
          throw error;
        }
      },
    };
  }
  const analysis = await analyzeResume({
    sections: sampleSections,
    redactPersonalInfo: true,
    provider,
  });
  process.stdout.write(`${JSON.stringify(analysis, null, 2)}\n`);
} catch (error) {
  const output = {
    code: error?.code || "AI_CHECK_FAILED",
    error: error?.message || "The provider check failed.",
  };
  if (debug) {
    diagnostic = error?.providerDiagnostic || diagnostic;
    if (!diagnostic && latestProviderResponse !== null) {
      const responseText = typeof latestProviderResponse === "string"
        ? latestProviderResponse
        : latestProviderResponse.text;
      let parseFailed = false;
      let validationIssues = [];
      try {
        const parsed = JSON.parse(responseText);
        const normalized = normalizeAiAnalysisOutput(parsed);
        const validation = aiAnalysisSchema.safeParse(normalized.value);
        if (!validation.success) validationIssues = validation.error.issues;
        else if (recomputeOverallScore(validation.data.categories) === null) {
          validationIssues = [{ path: ["categories"], code: "custom" }];
        }
      } catch {
        parseFailed = true;
      }
      diagnostic = createAnalysisDiagnostic({
        provider: activeProvider,
        request: latestRequest,
        response: latestProviderResponse,
        responseText,
        issues: validationIssues,
        parseFailed,
      });
    }
    output.diagnostic = diagnostic || createConfigurationDiagnostic();
  }
  process.stderr.write(`${JSON.stringify(output, null, 2)}\n`);
  process.exitCode = 1;
}
