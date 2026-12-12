import { GoogleGenAI } from "@google/genai";
import Groq from "groq-sdk";
import OpenAI from "openai";
import { AppError } from "../services/errors.js";

const DEFAULT_TIMEOUT_MS = 60_000;
export const GROQ_TPM_SAFE_TOKEN_BUDGET = 7_600;
const GROQ_SEED = 42;

export function getProviderApiKeyEnvironmentVariable(provider) {
  return { gemini: "GEMINI_API_KEY", groq: "GROQ_API_KEY", openai: "OPENAI_API_KEY" }[provider] || null;
}

function providerKey(provider, env) {
  const keyName = getProviderApiKeyEnvironmentVariable(provider);
  if (!keyName) throw new AppError(503, "AI_PROVIDER_UNSUPPORTED", "The configured AI provider is not supported.");
  if (provider === "gemini" && env.GEMINI_PAID_SERVICE_CONFIRMED !== "true") {
    throw new AppError(503, "AI_GEMINI_PAID_REQUIRED", "Gemini analysis requires an operator-confirmed paid service because resumes contain personal information.");
  }
  if (provider === "gemini" && env.GEMINI_TERMS_CONFIRMED !== "true") {
    throw new AppError(503, "AI_GEMINI_TERMS_REQUIRED", "The operator must confirm Gemini's current age, region, and business-use terms before enabling resume analysis.");
  }
  if (!env[keyName]) throw new AppError(503, "AI_NOT_CONFIGURED", "AI analysis is not configured on this server.");
  return env[keyName];
}

export function getAiProviderDetails(env = process.env) {
  const providerName = env.AI_PROVIDER || "gemini";
  const displayName = {
    gemini: "Google Gemini",
    groq: "GroqCloud",
    openai: "OpenAI",
  }[providerName];
  if (!displayName) throw new AppError(503, "AI_PROVIDER_UNSUPPORTED", "The configured AI provider is not supported.");
  const keyName = getProviderApiKeyEnvironmentVariable(providerName);
  const disclosure = {
    gemini: "Your resume text is sent to Google Gemini. Paid service is required. The operator must confirm the app is eligible under current terms, including professional/business use and restrictions concerning minors and regions. Prompts may be logged temporarily for safety, security, or legal requirements.",
    groq: "Your resume text is sent to GroqCloud. Inputs and outputs are not retained by default, but may be temporarily logged for reliability or abuse investigations for up to 30 days.",
    openai: "Your resume text is sent to OpenAI for processing. Review the provider's current data terms before use.",
  }[providerName];
  const geminiConfigurationConfirmed = providerName !== "gemini"
    || (env.GEMINI_PAID_SERVICE_CONFIRMED === "true" && env.GEMINI_TERMS_CONFIRMED === "true");
  return {
    provider: providerName,
    providerName: displayName,
    configured: Boolean(env[keyName] && env.AI_MODEL && env.AI_MODEL !== "replace-with-a-current-provider-model" && geminiConfigurationConfirmed),
    requiresPaidService: providerName === "gemini",
    requiresTermsConfirmation: providerName === "gemini",
    disclosure,
  };
}

export function getConfiguredProvider(env = process.env) {
  const providerName = env.AI_PROVIDER || "gemini";
  const apiKey = providerKey(providerName, env);
  const model = env.AI_MODEL;
  if (!model || model === "replace-with-a-current-provider-model") {
    throw new AppError(503, "AI_MODEL_NOT_CONFIGURED", "AI analysis is not configured on this server.");
  }

  if (providerName === "gemini") return createGeminiProvider({ apiKey, model });
  if (providerName === "groq") return createOpenAICompatibleProvider({ apiKey, model, providerName: "groq" });
  return createOpenAICompatibleProvider({ apiKey, model, providerName: "openai" });
}

function createGeminiProvider({ apiKey, model }) {
  const client = new GoogleGenAI({ apiKey, httpOptions: { timeout: DEFAULT_TIMEOUT_MS } });
  return {
    name: "gemini",
    model,
    async analyze({ systemPrompt, userPayload, jsonSchema, signal }) {
      const response = await client.interactions.create({
        model,
        system_instruction: systemPrompt,
        input: userPayload,
        response_format: { type: "text", mime_type: "application/json", schema: jsonSchema },
        store: false,
      }, {
        fetchOptions: { signal },
        timeout_ms: DEFAULT_TIMEOUT_MS,
        retries: { strategy: "none" },
      });
      return {
        text: response.output_text || "",
        httpStatus: 200,
        finishReason: response.finish_reason ?? null,
        promptTokens: response.usage?.prompt_tokens ?? null,
        completionTokens: response.usage?.completion_tokens ?? null,
      };
    },
  };
}

function createOpenAICompatibleProvider({ apiKey, model, providerName }) {
  const groqGptOss = providerName === "groq"
    && /^openai\/gpt-oss-(?:20b|120b)$/iu.test(model);
  const client = providerName === "groq"
    ? new Groq({ apiKey, maxRetries: 0, timeout: DEFAULT_TIMEOUT_MS })
    : new OpenAI({ apiKey, maxRetries: 0, timeout: DEFAULT_TIMEOUT_MS });

  return {
    name: providerName,
    model,
    async analyze({ systemPrompt, userPayload, jsonSchema, signal, isRepair = false }) {
      const systemMessage = groqGptOss
        ? `${systemPrompt}\n\nFollow this JSON Schema exactly for the response object:\n${JSON.stringify(jsonSchema)}`
        : systemPrompt;
      const maxCompletionTokens = providerName === "groq"
        ? (isRepair ? 1536 : 2560)
        : 4096;
      const requestContent = groqGptOss
        ? `${systemMessage}\n${userPayload}`
        : `${systemMessage}\n${userPayload}\n${JSON.stringify(jsonSchema)}`;
      const approximateInputTokens = Math.ceil(Buffer.byteLength(requestContent, "utf8") / 4);
      if (providerName === "groq" && approximateInputTokens + maxCompletionTokens > GROQ_TPM_SAFE_TOKEN_BUDGET) {
        throw new AppError(
          413,
          "AI_REQUEST_TOO_LARGE",
          "Request too large: the resume, prompt, and completion budget exceed the safe Groq token limit.",
        );
      }
      const response = await client.chat.completions.create({
        model,
        max_completion_tokens: maxCompletionTokens,
        temperature: 0.2,
        ...(providerName === "groq" ? { seed: GROQ_SEED } : {}),
        reasoning_effort: "low",
        messages: [
          { role: "system", content: systemMessage },
          { role: "user", content: userPayload },
        ],
        response_format: groqGptOss
          ? { type: "json_object" }
          : {
            type: "json_schema",
            json_schema: { name: "resume_analysis", strict: true, schema: jsonSchema },
          },
      }, { signal });
      const content = response.choices?.[0]?.message?.content;
      return {
        text: typeof content === "string" ? content : "",
        httpStatus: 200,
        finishReason: response.choices?.[0]?.finish_reason ?? null,
        promptTokens: response.usage?.prompt_tokens ?? null,
        completionTokens: response.usage?.completion_tokens ?? null,
      };
    },
  };
}
