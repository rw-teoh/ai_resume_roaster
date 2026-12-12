import assert from "node:assert/strict";
import test from "node:test";
import { handleRequestError } from "../app.js";
import { AppError } from "../src/services/errors.js";

function responseRecorder() {
  return {
    headers: {},
    statusCode: null,
    body: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test("unexpected upload errors return a reference and never log resume text", () => {
  const messages = [];
  const originalError = console.error;
  console.error = (...values) => messages.push(values);
  const response = responseRecorder();
  try {
    handleRequestError(
      new Error("Confidential resume phrase must not be logged."),
      { file: { originalname: "resume.pdf" } },
      response,
      () => {},
    );
  } finally {
    console.error = originalError;
  }

  assert.equal(response.statusCode, 500);
  assert.equal(response.body.code, "INTERNAL_ERROR");
  assert.match(response.body.referenceId, /^[0-9a-f]{8}$/u);
  assert.ok(response.body.error.includes(response.body.referenceId));
  assert.equal(messages.length, 1);
  assert.equal(messages[0][1].referenceId, response.body.referenceId);
  assert.doesNotMatch(JSON.stringify(messages), /Confidential resume phrase/u);
});

test("rate-limit responses include the retry delay in the body and header", () => {
  const response = responseRecorder();
  handleRequestError(
    new AppError(429, "AI_RATE_LIMIT", "Rate limited.", { retryAfterSeconds: 14 }),
    {},
    response,
    () => {},
  );

  assert.equal(response.statusCode, 429);
  assert.equal(response.headers["Retry-After"], "14");
  assert.equal(response.body.retryAfterSeconds, 14);
});

test("malformed-analysis diagnostics log the response reference and safe provider details only", () => {
  const diagnostic = {
    provider: "groq",
    model: "openai/gpt-oss-20b",
    finishReason: "stop",
    completionTokens: 900,
    jsonTruncated: false,
    validationErrors: [{ path: "overallScore", rule: "invalid type (expected number)" }],
    repairProviderError: {
      status: 400,
      type: "invalid_request_error",
      message: "The repair request was rejected.",
    },
  };
  const messages = [];
  const originalError = console.error;
  console.error = (...values) => messages.push(values);
  const response = responseRecorder();
  try {
    handleRequestError(
      new AppError(502, "AI_MALFORMED_OUTPUT", "Invalid field: overallScore has an unusable value.", {
        providerDiagnostic: diagnostic,
      }),
      { file: { originalname: "resume.pdf" } },
      response,
      () => {},
    );
  } finally {
    console.error = originalError;
  }

  assert.equal(messages.length, 1);
  assert.equal(messages[0][1].referenceId, response.body.referenceId);
  assert.equal(messages[0][1].message, "The repair request was rejected.");
  assert.deepEqual(messages[0][1].providerDiagnostic, diagnostic);
  assert.doesNotMatch(JSON.stringify(messages), /Private resume text/u);
});
