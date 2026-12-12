import { AppError } from "../services/errors.js";
import { getProviderApiKeyEnvironmentVariable } from "./providers.js";

function providerErrorBody(error) {
  if (error?.error && typeof error.error === "object") {
    if (error.error.error && typeof error.error.error === "object") return error.error.error;
    if (typeof error.error.message === "string") return error.error;
  }
  const message = typeof error?.message === "string" ? error.message : "";
  const jsonStart = message.indexOf("{");
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(message.slice(jsonStart));
      return parsed?.error && typeof parsed.error === "object" ? parsed.error : parsed;
    } catch {
      return null;
    }
  }
  return null;
}

function providerErrorMessage(error) {
  const body = providerErrorBody(error);
  return typeof body?.message === "string"
    ? body.message
    : typeof error?.message === "string" && !/failed_generation|resume|prompt|messages/iu.test(error.message)
      ? error.message
      : "Provider returned an error body that was omitted to protect request and generated content.";
}

function providerErrorCode(error) {
  return String(providerErrorBody(error)?.code || error?.code || "");
}

function providerErrorType(error) {
  const parsedType = providerErrorBody(error)?.type;
  if (parsedType && parsedType !== "Error") return parsedType;
  return error?.type || error?.constructor?.name || error?.name || "ProviderError";
}

function providerErrorText(error) {
  return `${providerErrorCode(error)} ${providerErrorMessage(error)} ${providerErrorType(error) || ""}`
    .toLowerCase();
}

function isNetworkError(error, timedOut) {
  const code = providerErrorCode(error);
  return timedOut
    || ["AbortError", "TimeoutError", "APIConnectionError", "ConnectionError"].includes(error?.name)
    || /^(ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|UND_ERR_)/u.test(code)
    || /fetch failed|network error|connection error|socket hang up/u.test(providerErrorText(error));
}

function retryAfterSeconds(error) {
  const headers = error?.headers || error?.response?.headers;
  const value = typeof headers?.get === "function"
    ? headers.get("retry-after")
    : headers?.["retry-after"] || headers?.["Retry-After"];
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.max(1, Math.ceil(seconds));
  const timestamp = Date.parse(value);
  if (Number.isFinite(timestamp)) return Math.max(1, Math.ceil((timestamp - Date.now()) / 1000));
  return undefined;
}

export function classifyProviderError(error, timedOut = false) {
  const message = providerErrorText(error);
  const status = Number(error?.status || error?.statusCode);

  if (status === 429) {
    const delay = retryAfterSeconds(error) || 60;
    return new AppError(429, "AI_RATE_LIMIT", `Rate limit: try again in ${delay} seconds.`, {
      retryAfterSeconds: delay,
    });
  }
  if (status === 401 || status === 403 || /invalid[_ -]?api[_ -]?key|incorrect api key|authentication failed|permission denied/u.test(message)) {
    return new AppError(502, "AI_INVALID_KEY", "Invalid key: check the provider API key and its account permissions.");
  }
  if (status === 404 || /model_not_found|model_decommissioned|model.+not found|model.+not available/u.test(message)) {
    return new AppError(502, "AI_MODEL_UNAVAILABLE", "Model not available: check AI_MODEL against the provider's currently available models.");
  }
  if (status === 413 || /context length|maximum context|too many tokens|request.{0,30}(too large|too long)|token.{0,30}(limit|too large)|payload too large|max[_ ]completion[_ ]tokens|completion tokens reached|output was truncated|output token limit/u.test(message)) {
    return new AppError(413, "AI_REQUEST_TOO_LARGE", "Request too large: the input or generated response exceeded the provider's token limit.");
  }
  if (status === 400 && /response[_ ]format|json[_ ]schema|structured output|unsupported.{0,30}(format|parameter)|format.{0,30}unsupported/u.test(message)) {
    return new AppError(502, "AI_SCHEMA_MISMATCH", "Schema mismatch: the configured model cannot accept the required structured response.");
  }
  if (isNetworkError(error, timedOut) || status >= 500) {
    return new AppError(503, "AI_NETWORK_ERROR", "Network error: the provider could not be reached or is temporarily unavailable.");
  }
  if (status === 400) {
    return new AppError(502, "AI_SCHEMA_MISMATCH", "Schema mismatch: check the provider model's structured-output support.");
  }
  return new AppError(502, "AI_PROVIDER_ERROR", "Provider request failed: check the provider configuration and try again.");
}

function normalizedText(text) {
  return text.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/gu, " ").trim();
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function redactInputPhrases(message, source, { phraseLength, minCharacters }) {
  const normalizedMessage = normalizedText(message);
  const normalizedInput = normalizedText(source);
  if (normalizedInput.length >= minCharacters && normalizedMessage.includes(normalizedInput)) {
    return message.replace(new RegExp(normalizedInput.split(" ").map(escapeRegex).join("[^A-Za-z0-9]+"), "giu"), "[REDACTED REQUEST TEXT]");
  }
  const words = normalizedInput.split(" ");
  const phrases = new Set();
  for (let index = 0; index <= words.length - phraseLength; index += 1) {
    const phrase = words.slice(index, index + phraseLength).join(" ");
    if (phrase.length >= minCharacters && normalizedMessage.includes(phrase)) phrases.add(phrase);
  }
  let safeMessage = message;
  for (const phrase of [...phrases].sort((left, right) => right.length - left.length)) {
    const pattern = phrase.split(" ").map(escapeRegex).join("[^A-Za-z0-9]+");
    safeMessage = safeMessage.replace(new RegExp(pattern, "giu"), "[REDACTED REQUEST TEXT]");
  }
  return safeMessage;
}

function sanitizeProviderMessage(message, request, env, sensitiveValues) {
  let safeMessage = message.replace(/[\r\n\t]+/gu, " ").trim();
  for (const providerName of ["gemini", "groq", "openai"]) {
    const apiKeyName = getProviderApiKeyEnvironmentVariable(providerName);
    const apiKey = env[apiKeyName];
    if (apiKey) safeMessage = safeMessage.split(apiKey).join("[REDACTED]");
  }
  safeMessage = safeMessage
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/giu, "Bearer [REDACTED]")
    .replace(/\b(?:sk|gsk|AIza)[-_][A-Za-z0-9_-]{8,}\b/gu, "[REDACTED]");
  for (const sensitiveValue of sensitiveValues) {
    safeMessage = redactInputPhrases(safeMessage, sensitiveValue, { phraseLength: 3, minCharacters: 15 });
  }
  safeMessage = redactInputPhrases(safeMessage, request?.userPayload || "", { phraseLength: 7, minCharacters: 40 });
  safeMessage = redactInputPhrases(safeMessage, request?.systemPrompt || "", { phraseLength: 8, minCharacters: 50 });
  return safeMessage.slice(0, 500) || "No provider error message was supplied.";
}

export function estimateApproximateRequestTokens(request) {
  const serializedSchema = JSON.stringify(request?.jsonSchema || {});
  const content = `${request?.systemPrompt || ""}\n${request?.userPayload || ""}\n${serializedSchema}`;
  return Math.ceil(Buffer.byteLength(content, "utf8") / 4);
}

function formatIssuePath(path = []) {
  return path.map((part, index) => {
    if (typeof part === "number") return `[${part}]`;
    const safePart = /^[A-Za-z0-9_]{1,40}$/u.test(String(part)) ? String(part) : "[field]";
    return index === 0 ? safePart : `.${safePart}`;
  }).join("");
}

function formatIssueRule(issue) {
  if (issue.code === "too_big" && Number.isFinite(issue.maximum)) {
    return `too long (maximum ${issue.maximum})`;
  }
  if (issue.code === "too_small" && Number.isFinite(issue.minimum)) {
    return `too short (minimum ${issue.minimum})`;
  }
  if (issue.code === "invalid_type" && typeof issue.expected === "string") {
    return `invalid type (expected ${issue.expected})`;
  }
  return String(issue.code || "invalid").slice(0, 40);
}

export function isJsonTruncated(text, finishReason = null) {
  if (finishReason === "length") return true;
  if (typeof text !== "string" || text.length === 0) return false;
  const stack = [];
  let inString = false;
  let escaped = false;
  for (const character of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === "\"") inString = false;
      continue;
    }
    if (character === "\"") inString = true;
    else if (character === "{" || character === "[") stack.push(character);
    else if (character === "}" || character === "]") {
      const opening = stack.pop();
      if ((character === "}" && opening !== "{") || (character === "]" && opening !== "[")) return false;
    }
  }
  return inString || stack.length > 0;
}

export function createAnalysisDiagnostic({
  provider,
  request,
  response = {},
  responseText = "",
  issues = [],
  parseFailed = false,
}) {
  const providerName = provider?.name || process.env.AI_PROVIDER || "unknown";
  const apiKeyVariable = getProviderApiKeyEnvironmentVariable(providerName);
  const finishReason = ["stop", "length", "tool_calls", "content_filter"].includes(response.finishReason)
    ? response.finishReason
    : null;
  const validationErrors = issues.slice(0, 8).map((issue) => ({
    path: formatIssuePath(issue.path) || "output",
    rule: formatIssueRule(issue),
  }));
  if (parseFailed && validationErrors.length === 0) {
    validationErrors.push({ path: "output", rule: "invalid JSON" });
  }
  return {
    provider: providerName,
    model: provider?.model || null,
    apiKeyVariable,
    apiKeySet: Boolean(apiKeyVariable && process.env[apiKeyVariable]),
    requestTokensApprox: estimateApproximateRequestTokens(request),
    httpStatus: Number.isSafeInteger(response.httpStatus) ? response.httpStatus : 200,
    finishReason,
    promptTokens: Number.isSafeInteger(response.promptTokens) ? response.promptTokens : null,
    completionTokens: Number.isSafeInteger(response.completionTokens) ? response.completionTokens : null,
    jsonTruncated: isJsonTruncated(responseText, finishReason),
    validationErrors,
  };
}

export function createProviderDiagnostic(error, { provider, request, env = process.env, sensitiveValues = [] }) {
  const providerName = provider?.name || env.AI_PROVIDER || "gemini";
  const apiKeyVariable = getProviderApiKeyEnvironmentVariable(providerName);
  const rawStatus = Number(error?.status || error?.statusCode);
  const body = providerErrorBody(error);
  const knownParameters = new Set([
    "max_completion_tokens",
    "reasoning_effort",
    "response_format",
    "model",
    "messages",
    "temperature",
    "top_p",
  ]);
  const messageParameter = typeof error?.message === "string"
    ? error.message.match(/(?:parameter|param)\s+["']?([A-Za-z0-9_.-]+)/iu)?.[1]
    : null;
  const rawParameter = body?.param || body?.parameter || error?.param || messageParameter;
  const parameter = knownParameters.has(String(rawParameter || ""))
    ? String(rawParameter)
    : null;
  const rawCode = providerErrorCode(error);
  const code = /^[A-Za-z0-9_.-]{1,80}$/u.test(rawCode) ? rawCode : null;
  const providerType = providerErrorType(error);
  const sdkType = error?.constructor?.name || error?.name;
  const rawType = !providerType || providerType === "Error" ? sdkType || "ProviderError" : providerType;
  const type = /^[A-Za-z0-9_.-]{1,80}$/u.test(String(rawType)) ? String(rawType) : "ProviderError";
  return {
    provider: providerName,
    model: provider?.model || env.AI_MODEL || null,
    apiKeyVariable,
    apiKeySet: Boolean(apiKeyVariable && env[apiKeyVariable]),
    requestTokensApprox: estimateApproximateRequestTokens(request),
    providerError: {
      status: Number.isFinite(rawStatus) ? rawStatus : null,
      type,
      code,
      parameter,
      message: sanitizeProviderMessage(providerErrorMessage(error), request, env, sensitiveValues),
    },
  };
}

export function createConfigurationDiagnostic(env = process.env) {
  const provider = env.AI_PROVIDER || "gemini";
  const apiKeyVariable = getProviderApiKeyEnvironmentVariable(provider);
  return {
    provider,
    model: env.AI_MODEL || null,
    apiKeyVariable,
    apiKeySet: Boolean(apiKeyVariable && env[apiKeyVariable]),
    providerCallMade: false,
  };
}
