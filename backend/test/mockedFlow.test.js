import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import PDFDocument from "pdfkit";
import { Op } from "sequelize";
import request from "supertest";
import test from "node:test";
import { createAuthRouter } from "../routes/auth.js";
import { createResumeRouter } from "../routes/resumes.js";
import { AppError } from "../src/services/errors.js";

function matches(row, where = {}) {
  for (const key of Reflect.ownKeys(where)) {
    const expected = where[key];
    if (key === Op.or) {
      if (!expected.some((clause) => matches(row, clause))) return false;
      continue;
    }
    if (expected && typeof expected === "object" && !(expected instanceof Date)) {
      for (const operator of Reflect.ownKeys(expected)) {
        const actual = row[key];
        const target = expected[operator];
        if (operator === Op.gte && !(actual >= target)) return false;
        if (operator === Op.gt && !(actual > target)) return false;
        if (operator === Op.lte && !(actual <= target)) return false;
        if (operator === Op.lt && !(actual < target)) return false;
        if (operator === Op.ne && actual === target) return false;
      }
    } else if (row[key] !== expected) {
      return false;
    }
  }
  return true;
}

function memoryDatabase() {
  const users = [];
  const sessions = [];
  const registrationEvents = [];
  const analyses = [];
  const usage = [];
  const requests = [];
  function instance(row, collection, _key) {
    return Object.assign(row, {
      async update(changes) {
        Object.assign(row, changes, { updatedAt: new Date() });
        return this;
      },
      async destroy() {
        const index = collection.indexOf(row);
        if (index >= 0) collection.splice(index, 1);
      },
    });
  }
  function makeModel(collection, idField = "id") {
    return {
      async create(values) {
        const row = { ...values, [idField]: values[idField] || crypto.randomUUID(), createdAt: new Date(), updatedAt: new Date() };
        collection.push(row);
        return instance(row, collection, idField);
      },
      async findByPk(id) {
        const row = collection.find((entry) => entry[idField] === id);
        return row ? instance(row, collection, idField) : null;
      },
      async findOne({ where }) {
        const row = collection.find((entry) => matches(entry, where));
        return row ? instance(row, collection, idField) : null;
      },
      async findAndCountAll({ where, order: _order, limit, offset }) {
        const rows = collection.filter((entry) => matches(entry, where)).sort((a, b) => b.createdAt - a.createdAt);
        return { count: rows.length, rows: rows.slice(offset, offset + limit).map((row) => instance(row, collection, idField)) };
      },
      async count({ where }) {
        return collection.filter((row) => matches(row, where)).length;
      },
      async update(changes, { where }) {
        const found = collection.filter((row) => matches(row, where));
        found.forEach((row) => Object.assign(row, changes));
        return [found.length];
      },
      async destroy({ where, force: _force }) {
        const found = collection.filter((row) => matches(row, where));
        for (const row of found) collection.splice(collection.indexOf(row), 1);
        return found.length;
      },
    };
  }

  const User = makeModel(users);
  User.create = async (values) => {
    if (users.some((user) => user.email === values.email)) {
      const error = new Error("duplicate");
      error.name = "SequelizeUniqueConstraintError";
      throw error;
    }
    return makeModel(users).create(values);
  };
  User.destroy = async ({ where }) => {
    const found = users.filter((user) => matches(user, where));
    for (const user of found) users.splice(users.indexOf(user), 1);
    for (const session of sessions.filter((row) => found.some((user) => user.id === row.userId))) {
      sessions.splice(sessions.indexOf(session), 1);
    }
    for (const analysis of analyses.filter((row) => found.some((user) => user.id === row.userId))) {
      analyses.splice(analyses.indexOf(analysis), 1);
    }
    return found.length;
  };

  const models = {
    User,
    Session: makeModel(sessions),
    RegistrationEvent: makeModel(registrationEvents),
    ResumeAnalysis: makeModel(analyses),
    UsageEvent: makeModel(usage),
    AnalysisRequest: makeModel(requests, "idempotencyKeyHash"),
  };
  return {
    rows: { users, sessions, registrationEvents, analyses, usage, requests },
    models,
    sequelize: {
      async transaction(callback) {
        return callback({ LOCK: { UPDATE: "UPDATE" } });
      },
      async query() {
        return [[]];
      },
    },
  };
}

function validAiResult() {
  const categories = [
    ["experience", "Experience"],
    ["summary", "Summary"],
    ["skills", "Skills"],
    ["education", "Education"],
    ["grammar", "Grammar"],
    ["ats", "ATS compatibility"],
    ["readability", "Readability"],
  ].map(([id, name]) => ({
    id,
    name,
    status: "scored",
    score: 70,
    explanation: "Evidence supports this result.",
    weaknesses: ["Impact is unclear."],
    suggestions: ["Add a verified result."],
  }));
  return {
    schemaVersion: 1,
    overallScore: 70,
    overallSummary: "A useful start with room to show impact.",
    roast: { mild: "Good start.", medium: "Show the results.", savage: "Where is the impact?" },
    categories,
    keyWeaknesses: [
      { title: "Few outcomes", reason: "Results are missing." },
      { title: "Broad skills", reason: "Skills need context." },
      { title: "Short summary", reason: "The target role is unclear." },
    ],
    recommendations: [
      { title: "Add impact", why: "Use a true measurable outcome.", priority: "high" },
      { title: "Tune summary", why: "Name the role.", priority: "medium" },
      { title: "Group skills", why: "Make tools easier to scan.", priority: "medium" },
      { title: "Proofread", why: "Review before sending.", priority: "low" },
    ],
    sentenceRewrites: [],
    positiveHighlights: ["Relevant development experience."],
    marks: [{
      sectionId: "experience",
      quote: "Built software for customers",
      type: "circle",
      note: { mild: "Add a result.", medium: "Show impact.", savage: "The outcome is missing." },
    }],
    sectionNotes: [],
    jobMatch: null,
  };
}

async function createResumePdf(text) {
  const document = new PDFDocument();
  const chunks = [];
  document.on("data", (chunk) => chunks.push(chunk));
  const finished = once(document, "end").then(() => Buffer.concat(chunks));
  document.text(text, { width: 500 });
  document.end();
  return finished;
}

test("mocked full flow extracts, analyzes, saves, deduplicates, authorizes, and claims a guest report", async (t) => {
  const oldEnvironment = {};
  const environment = {
    NODE_ENV: "test",
    JWT_ACCESS_SECRET: "a".repeat(48),
    JWT_REFRESH_SECRET: "b".repeat(48),
    GUEST_COOKIE_SECRET: "c".repeat(48),
    IP_HASH_SECRET: "d".repeat(48),
    CLAIM_TOKEN_SECRET: "e".repeat(48),
    GUEST_DAILY_LIMIT: "1",
    USER_DAILY_LIMIT: "10",
    GLOBAL_DAILY_AI_LIMIT: "1",
  };
  for (const [key, value] of Object.entries(environment)) {
    oldEnvironment[key] = process.env[key];
    process.env[key] = value;
  }
  t.after(() => {
    for (const key of Object.keys(environment)) {
      if (oldEnvironment[key] === undefined) delete process.env[key];
      else process.env[key] = oldEnvironment[key];
    }
  });

  const database = memoryDatabase();
  const app = express();
  app.use(express.json());
  let failNextAnalysis = true;
  let providerCalls = 0;
  app.use("/api/resumes", createResumeRouter(database, {
    providerFactory: () => ({
      name: "mock",
      model: "test-model",
      async analyze() {
        providerCalls += 1;
        if (failNextAnalysis) {
          failNextAnalysis = false;
          throw new Error("mock provider failure");
        }
        return JSON.stringify(validAiResult());
      },
    }),
  }));
  app.use("/api/auth", createAuthRouter(database, {
    resolveMx: async () => [{ exchange: "mx.example.test" }],
  }));
  app.use((error, _request, response, _next) => {
    const status = error instanceof AppError ? error.status : 500;
    response.status(status).json({
      code: error.code || "INTERNAL_ERROR",
      error: error.message,
    });
  });

  const guest = request.agent(app);
  const csrf = await guest.get("/api/auth/csrf");
  assert.equal(csrf.status, 200);
  const idempotencyKey = "01f53201-56fd-4cae-9fd8-1673a7322140";
  const pdf = await createResumePdf([
    "EXPERIENCE",
    "Built software for customers with JavaScript and improved a key workflow for a team.",
    "Worked with product colleagues and delivered reliable updates across several customer projects.",
    "Used testing and code review to improve quality and help the team ship changes on time.",
  ].join("\n"));
  const submit = () => guest.post("/api/resumes/analyze")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .set("Idempotency-Key", idempotencyKey)
    .field("consent", "true")
    .field("heat", "Medium")
    .field("idempotencyKey", idempotencyKey)
    .attach("file", pdf, { filename: "resume.pdf", contentType: "application/pdf" });

  const failed = await submit();
  assert.equal(failed.status, 502);
  assert.equal(failed.body.code, "AI_PROVIDER_ERROR");
  assert.equal(database.rows.usage.length, 1);
  assert.equal(database.rows.usage[0].status, "failed");
  assert.equal(database.rows.requests.length, 0);

  const placementLogs = [];
  const previousInfo = console.info;
  console.info = (...args) => placementLogs.push(args);
  let first;
  try {
    first = await submit();
  } finally {
    console.info = previousInfo;
  }
  assert.equal(first.status, 201, first.body.error);
  assert.equal(first.body.analysis.overallScore, 70);
  assert.equal(first.body.sections[0].text.includes("Built software for customers"), true);
  assert.ok(first.body.claimToken);
  assert.equal(database.rows.analyses.length, 1);
  assert.equal(database.rows.usage.length, 2);
  assert.equal(database.rows.usage[1].status, "completed");
  assert.equal(first.body.quota.remaining, 0);
  assert.equal(placementLogs.length, 1);
  assert.equal(placementLogs[0][0], "Resume mark placement summary");
  assert.equal(placementLogs[0][1].placed, 3);
  assert.equal(placementLogs[0][1].noteOnly, 0);
  assert.doesNotMatch(JSON.stringify(placementLogs), /Built software for customers/u);

  const duplicate = await submit();
  assert.equal(duplicate.status, 200, duplicate.body.error);
  assert.equal(duplicate.body.idempotentReplay, true);
  assert.equal(database.rows.analyses.length, 1);
  assert.equal(database.rows.usage.length, 2);

  const sameContent = await guest.post("/api/resumes/analyze")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .set("Idempotency-Key", "61451422-9f4d-482f-ae45-d2fa9adfe9b6")
    .field("consent", "true")
    .field("heat", "Medium")
    .field("idempotencyKey", "61451422-9f4d-482f-ae45-d2fa9adfe9b6")
    .attach("file", pdf, { filename: "resume-copy.pdf", contentType: "application/pdf" });
  assert.equal(sameContent.status, 200, sameContent.body.error);
  assert.equal(sameContent.body.duplicate, true);
  assert.equal(sameContent.body.roastAgainAvailable, false);
  assert.equal(providerCalls, 2);
  assert.equal(database.rows.analyses.length, 1);
  assert.equal(database.rows.usage.length, 2);

  const ownReport = await guest.get(`/api/resumes/${first.body.id}`);
  assert.equal(ownReport.status, 200);
  assert.deepEqual(ownReport.body.extraction, { truncated: false, characterLimit: 7000, notices: [] });
  const otherGuest = await request(app).get(`/api/resumes/${first.body.id}`);
  assert.equal(otherGuest.status, 404);

  const registration = await guest.post("/api/auth/register")
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({
      email: "reader@example.com",
      fullName: "Reader Example",
      roleType: "Job seeker",
      experienceLevel: "0-2 years",
      password: "A-strong-password-77",
      confirmPassword: "A-strong-password-77",
    });
  assert.equal(registration.status, 201, registration.body.error);
  assert.equal(registration.body.user.email, "reader@example.com");
  assert.equal(Object.hasOwn(registration.body.user, "emailVerified"), false);
  assert.equal((await guest.get("/api/auth/me")).status, 200);
  const claim = await guest.post(`/api/resumes/${first.body.id}/claim`)
    .set("X-CSRF-Token", csrf.body.csrfToken)
    .send({ claimToken: first.body.claimToken });
  assert.equal(claim.status, 200, claim.body.error);
  assert.equal(database.rows.analyses[0].userId, registration.body.user.id);
  assert.equal(database.rows.analyses[0].expiresAt, null);

  const history = await guest.get("/api/resumes/history");
  assert.equal(history.status, 200);
  assert.equal(history.body.reports.length, 1);
  assert.equal(Object.keys(history.body.reports[0]).includes("sections"), false);
  assert.equal((await guest.get("/api/resumes/quota")).body.globalRemaining, 0);

  const pdfResponse = await guest.get(`/api/resumes/${first.body.id}/report?heat=savage`);
  assert.equal(pdfResponse.status, 200);
  assert.match(pdfResponse.headers["content-type"], /application\/pdf/u);
  assert.equal(pdfResponse.body.subarray(0, 4).toString("ascii"), "%PDF");

  const originalRefreshHash = database.rows.sessions[0].tokenHash;
  const refresh = await guest.post("/api/auth/refresh")
    .set("X-CSRF-Token", csrf.body.csrfToken);
  assert.equal(refresh.status, 200, refresh.body.error);
  assert.ok(database.rows.sessions[0].revokedAt);
  assert.equal(database.rows.sessions.length, 2);
  assert.notEqual(database.rows.sessions[1].tokenHash, originalRefreshHash);
  assert.equal((await guest.get("/api/auth/me")).status, 200);

  const deletion = await guest.delete("/api/auth/account")
    .set("X-CSRF-Token", csrf.body.csrfToken);
  assert.equal(deletion.status, 204);
  assert.equal(database.rows.users.length, 0);
  assert.equal(database.rows.analyses.length, 0);
  assert.equal(database.rows.sessions.length, 0);
});
