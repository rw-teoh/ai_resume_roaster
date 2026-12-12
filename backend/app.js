import express from "express";
import { randomUUID } from "node:crypto";
import helmet from "helmet";
import cors from "cors";
import multer from "multer";
import { createDatabase } from "./src/db/index.js";
import { AppError } from "./src/services/errors.js";
import { createResumeRouter } from "./routes/resumes.js";
import { createAuthRouter } from "./routes/auth.js";
import { constantTimeEqual } from "./src/auth/security.js";

const app = express();
if (process.env.NODE_ENV === "production"
    && (!process.env.API_PROXY_SECRET || process.env.API_PROXY_SECRET.startsWith("replace-with-")
      || process.env.API_PROXY_SECRET.length < 32)) {
  throw new Error("Set API_PROXY_SECRET to a random value of at least 32 characters so the backend accepts API requests only through the same-origin proxy.");
}
app.set("trust proxy", process.env.TRUST_PROXY === "1" ? 1 : false);
const allowedOrigins = (process.env.CORS_ORIGINS || "http://localhost:5173,http://127.0.0.1:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

export const database = createDatabase();

app.disable("x-powered-by");
app.use(helmet());
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error("Origin is not allowed"));
    },
    credentials: true,
  }),
);
app.use(express.json({ limit: "1mb" }));

app.get("/health", async (_request, response) => {
  if (!database) {
    response.json({ ok: true, database: "not_configured" });
    return;
  }
  try {
    await database.sequelize.authenticate();
    response.json({ ok: true, database: "connected" });
  } catch {
    response.status(503).json({ ok: false, database: "unavailable" });
  }
});

app.use("/api", (request, _response, next) => {
  if (process.env.NODE_ENV === "production"
      && !constantTimeEqual(request.get("x-api-proxy-secret"), process.env.API_PROXY_SECRET)) {
    next(new AppError(404, "NOT_FOUND", "This route could not be found."));
    return;
  }
  next();
});

app.use("/api/resumes", createResumeRouter(database));
app.use("/api/auth", createAuthRouter(database));

function safeErrorMessage(error) {
  return String(error?.message || "Unknown error")
    .replace(/[\r\n\t]+/gu, " ")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/giu, "Bearer [REDACTED]")
    .replace(/\b(?:sk|gsk|AIza)[-_][A-Za-z0-9_-]{8,}\b/gu, "[REDACTED]")
    .replace(/\b(password|token|secret|api[_-]?key)\b\s*[:=]\s*[^\s,;]+/giu, "$1=[REDACTED]")
    .slice(0, 500);
}

export function handleRequestError(error, request, response, _next) {
  if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
    response.status(413).json({
      code: "FILE_TOO_LARGE",
      error: "The resume is larger than 10 MB. Choose a smaller file.",
    });
    return;
  }
  if (error instanceof multer.MulterError) {
    response.status(400).json({ code: "INVALID_UPLOAD", error: "The upload could not be processed." });
    return;
  }
  if (error instanceof AppError) {
    const payload = { code: error.code, error: error.message };
    if (error.status >= 500 || error.providerDiagnostic) {
      payload.referenceId = randomUUID().slice(0, 8);
      const providerErrorMessage = error.providerDiagnostic?.providerError?.message
        || error.providerDiagnostic?.repairProviderError?.message;
      console.error("Request failed", {
        referenceId: payload.referenceId,
        code: error.code,
        name: error.name,
        message: providerErrorMessage
          || (request.file ? "Omitted to prevent uploaded resume content from entering logs." : safeErrorMessage(error)),
        ...(error.providerDiagnostic ? { providerDiagnostic: error.providerDiagnostic } : {}),
      });
    }
    if (error.retryAfterSeconds) {
      response.setHeader("Retry-After", String(error.retryAfterSeconds));
      payload.retryAfterSeconds = error.retryAfterSeconds;
    }
    response.status(error.status).json(payload);
    return;
  }
  if (/^Sequelize(?:Connection|HostNotFound|HostNotReachable)/u.test(error?.name || "")) {
    const referenceId = randomUUID().slice(0, 8);
    console.error("Database request failed", {
      referenceId,
      name: error.name,
      code: error.code || "DATABASE_UNAVAILABLE",
    });
    response.status(503).json({
      code: "DATABASE_UNAVAILABLE",
      error: `The database is currently unavailable. Reference ID: ${referenceId}`,
      referenceId,
    });
    return;
  }
  if (error?.type === "entity.parse.failed") {
    response.status(400).json({ code: "INVALID_JSON", error: "The request body is not valid JSON." });
    return;
  }
  const referenceId = randomUUID().slice(0, 8);
  console.error("Unhandled request error", {
    referenceId,
    name: error?.name || "Error",
    code: error?.code || "UNKNOWN",
    message: request.file
      ? "Omitted to prevent uploaded resume content from entering logs."
      : safeErrorMessage(error),
  });
  response.status(500).json({
    code: "INTERNAL_ERROR",
    error: `The server could not complete the request. Reference ID: ${referenceId}`,
    referenceId,
  });
}

app.use(handleRequestError);

export default app;
