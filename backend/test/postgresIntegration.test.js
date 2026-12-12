import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import express from "express";
import PDFDocument from "pdfkit";
import { Op } from "sequelize";
import request from "supertest";
import test from "node:test";
import { createAuthRouter } from "../routes/auth.js";
import { createResumeRouter } from "../routes/resumes.js";
import { authCookieNames, hashClientIp, hashGuestIdentity } from "../src/auth/security.js";
import { createDatabase } from "../src/db/index.js";
import { AppError } from "../src/services/errors.js";
import { purgeExpiredGuestData } from "../src/services/retention.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl && process.env.npm_lifecycle_event === "test:postgres") {
  throw new Error("Set TEST_DATABASE_URL to the migrated, dedicated PostgreSQL database before running test:postgres.");
}

function analysisResult(jobDescriptionProvided = false) {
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
    suggestions: ["Add a verified outcome."],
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
    jobMatch: jobDescriptionProvided ? {
      matchScore: 60,
      found: ["JavaScript"],
      missing: ["TypeScript"],
      advice: "Add missing skills only when you genuinely have them.",
    } : null,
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

test("migrated PostgreSQL supports the real report, quota, claim, and cross-account flow", {
  skip: !databaseUrl,
}, async (t) => {
  const previousEnvironment = {};
  const environment = {
    NODE_ENV: "test",
    DATABASE_URL: databaseUrl,
    DATABASE_SSL: "false",
    JWT_ACCESS_SECRET: "a".repeat(48),
    JWT_REFRESH_SECRET: "b".repeat(48),
    GUEST_COOKIE_SECRET: "c".repeat(48),
    IP_HASH_SECRET: randomBytes(48).toString("base64url"),
    CLAIM_TOKEN_SECRET: "e".repeat(48),
    REGISTRATION_DAILY_CAP_PER_IP: "10",
    GUEST_DAILY_LIMIT: "2",
    USER_DAILY_LIMIT: "10",
    GLOBAL_DAILY_AI_LIMIT: "20",
  };
  for (const [key, value] of Object.entries(environment)) {
    previousEnvironment[key] = process.env[key];
    process.env[key] = value;
  }

  const database = createDatabase(databaseUrl);
  const createdUserIds = [];
  const createdAnalysisIds = [];
  const testIpHashes = new Set();
  t.after(async () => {
    for (const ipHash of testIpHashes) {
      await database.models.UsageEvent.destroy({ where: { ipHash } });
      await database.models.RegistrationEvent.destroy({ where: { ipHash } });
    }
    if (createdAnalysisIds.length) {
      await database.models.ResumeAnalysis.destroy({ where: { id: createdAnalysisIds } });
      await database.models.AnalysisRequest.destroy({ where: { analysisId: createdAnalysisIds } });
    }
    if (createdUserIds.length) {
      await database.models.User.destroy({ where: { id: createdUserIds }, force: true });
    }
    await database.sequelize.close();
    for (const key of Object.keys(environment)) {
      if (previousEnvironment[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnvironment[key];
    }
  });

  await database.sequelize.authenticate();
  const tableNames = await database.sequelize.getQueryInterface().showAllTables();
  for (const table of ["Users", "Sessions", "ResumeAnalyses", "UsageEvents", "AnalysisRequests", "RegistrationEvents"]) {
    assert.ok(tableNames.includes(table), `Expected migrated table ${table}.`);
  }
  const now = new Date();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const nextDay = new Date(dayStart);
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  const existingGlobalUsage = await database.models.UsageEvent.count({
    where: { createdAt: { [Op.gte]: dayStart, [Op.lt]: nextDay }, status: { [Op.ne]: "failed" } },
  });
  process.env.GLOBAL_DAILY_AI_LIMIT = String(existingGlobalUsage + 10);

  const app = express();
  app.set("trust proxy", 1);
  app.use((request, _response, next) => {
    testIpHashes.add(hashClientIp(request.ip));
    next();
  });
  app.use(express.json());
  let providerCalls = 0;
  let failNextProviderCall = true;
  app.use("/api/resumes", createResumeRouter(database, {
    providerFactory: () => ({
      name: "mock",
      model: "postgres-integration",
      async analyze({ userPayload }) {
        providerCalls += 1;
        if (failNextProviderCall) {
          failNextProviderCall = false;
          throw new Error("mock provider failure");
        }
        const payloadStart = userPayload.indexOf("\n") + 1;
        const payloadEnd = userPayload.lastIndexOf("\n<");
        const payload = JSON.parse(userPayload.slice(payloadStart, payloadEnd));
        return JSON.stringify(analysisResult(Boolean(payload.job_description)));
      },
    }),
  }));
  app.use("/api/auth", createAuthRouter(database, {
    resolveMx: async () => [{ exchange: "mx.example.test" }],
  }));
  app.use((error, _request, response, _next) => {
    const status = error instanceof AppError ? error.status : 500;
    response.status(status).json({ code: error.code || "INTERNAL_ERROR", error: error.message });
  });

  const guest = request.agent(app);
  const guestCsrf = await guest.get("/api/auth/csrf");
  assert.equal(guestCsrf.status, 200);
  const guestQuota = await guest.get("/api/resumes/quota");
  assert.equal(guestQuota.status, 200);
  const missingRefresh = await guest.post("/api/auth/refresh")
    .set("X-CSRF-Token", guestCsrf.body.csrfToken);
  assert.equal(missingRefresh.status, 401);
  assert.equal(
    missingRefresh.headers["set-cookie"].some((cookie) => cookie.startsWith(`${authCookieNames.csrf}=`)),
    false,
  );
  const idempotencyKey = crypto.randomUUID();
  const resumeText = [
    "EXPERIENCE",
    "Built software for customers with JavaScript and improved a key workflow for a team.",
    "Worked with product colleagues and delivered reliable updates across several customer projects.",
    "Used testing and code review to improve quality and help the team ship changes on time.",
  ].join("\n");
  const pdf = await createResumePdf(resumeText);
  const submitGuest = (agent, csrfToken, key, ip, jobDescription = "") => {
    let upload = agent.post("/api/resumes/analyze")
      .set("X-CSRF-Token", csrfToken)
      .set("Idempotency-Key", key)
      .field("consent", "true")
      .field("heat", "Medium")
      .field("jobDescription", jobDescription)
      .field("idempotencyKey", key)
      .attach("file", pdf, { filename: "postgres-resume.pdf", contentType: "application/pdf" });
    if (ip) upload = upload.set("X-Forwarded-For", ip);
    return upload;
  };
  const failedAttempt = await submitGuest(guest, guestCsrf.body.csrfToken, idempotencyKey);
  assert.equal(failedAttempt.status, 502);
  assert.equal(failedAttempt.body.code, "AI_PROVIDER_ERROR");
  assert.equal(await database.models.UsageEvent.count({ where: { status: "failed" } }), 1);
  assert.equal((await guest.get("/api/resumes/quota")).body.remaining, 2);

  const submission = await submitGuest(guest, guestCsrf.body.csrfToken, idempotencyKey);

  assert.equal(submission.status, 201, submission.body.error);
  assert.equal(submission.body.analysis.overallScore, 70);
  assert.ok(submission.body.claimToken);
  createdAnalysisIds.push(submission.body.id);
  assert.ok(Math.abs(new Date(submission.body.expiresAt).getTime() - Date.now() - 86_400_000) < 10_000);
  assert.equal(submission.body.sections[0].text.includes("Built software for customers"), true);

  const duplicate = await submitGuest(guest, guestCsrf.body.csrfToken, crypto.randomUUID());
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.body.duplicate, true);

  const secondIdempotencyKey = crypto.randomUUID();
  const secondSubmission = await submitGuest(
    guest,
    guestCsrf.body.csrfToken,
    secondIdempotencyKey,
    undefined,
    "A different data analyst role with distinct requirements.",
  );
  assert.equal(secondSubmission.status, 201, secondSubmission.body.error);
  createdAnalysisIds.push(secondSubmission.body.id);
  assert.equal(secondSubmission.body.quota.remaining, 0);
  const guestQuotaDenied = await submitGuest(
    guest,
    guestCsrf.body.csrfToken,
    crypto.randomUUID(),
    undefined,
    "A separate project manager role for quota testing.",
  );
  assert.equal(guestQuotaDenied.status, 429);
  assert.equal(guestQuotaDenied.body.code, "GUEST_DAILY_LIMIT");
  assert.equal((await guest.get(`/api/resumes/${submission.body.id}`)).status, 200);

  const secondDeleted = await guest.delete(`/api/resumes/${secondSubmission.body.id}`)
    .set("X-CSRF-Token", guestCsrf.body.csrfToken);
  assert.equal(secondDeleted.status, 204);

  const globalUsed = await database.models.UsageEvent.count({
    where: { createdAt: { [Op.gte]: dayStart, [Op.lt]: nextDay }, status: { [Op.ne]: "failed" } },
  });
  process.env.GLOBAL_DAILY_AI_LIMIT = String(globalUsed);
  const globalCapGuest = request.agent(app);
  const globalCapCsrf = await globalCapGuest.get("/api/auth/csrf");
  assert.equal(globalCapCsrf.status, 200);
  const resetAt = nextDay.toISOString();
  const globalQuotaDenied = await submitGuest(
    globalCapGuest,
    globalCapCsrf.body.csrfToken,
    crypto.randomUUID(),
    "198.51.100.10",
  );
  assert.equal(globalQuotaDenied.status, 429);
  assert.equal(globalQuotaDenied.body.code, "GLOBAL_DAILY_LIMIT");
  assert.ok(globalQuotaDenied.body.error.includes(resetAt));
  assert.equal(providerCalls, 3);
  process.env.GLOBAL_DAILY_AI_LIMIT = "20";

  const register = async (agent, csrf, email) => {
    const response = await agent.post("/api/auth/register")
      .set("X-CSRF-Token", csrf)
      .send({
        email,
        fullName: "Integration Reader",
        roleType: "Job seeker",
        experienceLevel: "0-2 years",
        password: "A-strong-password-77",
        confirmPassword: "A-strong-password-77",
      });
    assert.equal(response.status, 201, response.body.error);
    createdUserIds.push(response.body.user.id);
    assert.equal(response.body.user.email, email);
    const cookies = response.headers["set-cookie"];
    assert.ok(cookies.some((cookie) => /rr_access=.*HttpOnly/iu.test(cookie)));
    assert.ok(cookies.some((cookie) => /rr_refresh=.*HttpOnly/iu.test(cookie)));
    return response.body.user;
  };

  const userA = await register(guest, guestCsrf.body.csrfToken, `a-${crypto.randomUUID()}@example.test`);
  const updatedProfile = await guest.patch("/api/auth/me/profile")
    .set("X-CSRF-Token", guestCsrf.body.csrfToken)
    .send({ industry: "Analytics", targetRole: "Senior analyst", country: "Malaysia" });
  assert.equal(updatedProfile.status, 200, updatedProfile.body.error);
  assert.equal(updatedProfile.body.user.industry, "Analytics");
  assert.equal(updatedProfile.body.user.targetRole, "Senior analyst");
  assert.equal((await guest.get("/api/auth/me")).body.user.country, "Malaysia");
  const claim = await guest.post(`/api/resumes/${submission.body.id}/claim`)
    .set("X-CSRF-Token", guestCsrf.body.csrfToken)
    .send({ claimToken: submission.body.claimToken });
  assert.equal(claim.status, 200, claim.body.error);
  process.env.USER_DAILY_LIMIT = "1";
  await database.models.UsageEvent.create({
    userId: userA.id,
    ipHash: Array.from(testIpHashes)[0],
    guestHash: null,
    status: "completed",
  });
  const exhaustedQuota = await guest.get("/api/resumes/quota");
  assert.equal(exhaustedQuota.status, 200, `Quota read failed with ${exhaustedQuota.body.code || "no code"}.`);
  assert.equal(exhaustedQuota.body.remaining, 0, `Unexpected quota fields: ${Object.keys(exhaustedQuota.body).join(", ")}.`);
  assert.equal((await guest.get("/api/resumes/history")).status, 200);
  process.env.USER_DAILY_LIMIT = "10";

  const longResumePdf = await createResumePdf(
    `EXPERIENCE\n${"Built software for customers and improved a key workflow for a team. ".repeat(500)}`,
  );
  const longResumeKey = crypto.randomUUID();
  const truncatedSubmission = await guest.post("/api/resumes/analyze")
    .set("X-CSRF-Token", guestCsrf.body.csrfToken)
    .set("Idempotency-Key", longResumeKey)
    .field("consent", "true")
    .field("heat", "Medium")
    .field("idempotencyKey", longResumeKey)
    .attach("file", longResumePdf, { filename: "long-resume.pdf", contentType: "application/pdf" });
  assert.equal(truncatedSubmission.status, 201, truncatedSubmission.body.error);
  assert.equal(truncatedSubmission.body.extraction.truncated, true);
  createdAnalysisIds.push(truncatedSubmission.body.id);
  assert.deepEqual(truncatedSubmission.body.extraction.notices, ["Only the first 7,000 characters were used."]);
  const persistedTruncation = await database.models.ResumeAnalysis.findByPk(truncatedSubmission.body.id);
  assert.equal(persistedTruncation.extractionTruncated, true);
  assert.equal(persistedTruncation.extractionCharacterLimit, 7_000);
  const reopenedTruncated = await guest.get(`/api/resumes/${truncatedSubmission.body.id}`);
  assert.deepEqual(reopenedTruncated.body.extraction, {
    truncated: true,
    characterLimit: 7_000,
    notices: ["Only the first 7,000 characters were used."],
  });
  assert.equal(providerCalls, 4);

  const userBAgent = request.agent(app);
  const userBCsrf = await userBAgent.get("/api/auth/csrf");
  const userB = await register(userBAgent, userBCsrf.body.csrfToken, `b-${crypto.randomUUID()}@example.test`);
  assert.notEqual(userA.id, userB.id);

  const foreignPaths = [
    `/api/resumes/${submission.body.id}`,
    `/api/resumes/${submission.body.id}/report?heat=medium`,
  ];
  for (const path of foreignPaths) {
    assert.equal((await userBAgent.get(path)).status, 404, `${path} must not disclose another user's report.`);
  }
  assert.equal((await userBAgent.delete(`/api/resumes/${submission.body.id}`)
    .set("X-CSRF-Token", userBCsrf.body.csrfToken)).status, 404);
  const userBHistory = await userBAgent.get("/api/resumes/history");
  assert.equal(userBHistory.status, 200);
  assert.equal(userBHistory.body.reports.some((report) => report.id === submission.body.id), false);
  assert.ok(await database.models.Session.count({ where: { userId: userB.id } }) > 0);
  const deletedUserAccount = await userBAgent.delete("/api/auth/account")
    .set("X-CSRF-Token", userBCsrf.body.csrfToken);
  assert.equal(deletedUserAccount.status, 204);
  assert.equal(await database.models.User.findByPk(userB.id), null);
  assert.equal(await database.models.Session.count({ where: { userId: userB.id } }), 0);
  assert.equal((await userBAgent.get("/api/auth/me")).status, 401);

  const ownReport = await guest.get(`/api/resumes/${submission.body.id}`);
  assert.equal(ownReport.status, 200);
  const ownPdf = await guest.get(`/api/resumes/${submission.body.id}/report?heat=savage`);
  assert.equal(ownPdf.status, 200);
  assert.equal(ownPdf.body.subarray(0, 4).toString("ascii"), "%PDF");
  const historyReports = (await guest.get("/api/resumes/history")).body.reports;
  assert.ok(historyReports.some((report) => report.id === submission.body.id));

  const deleted = await guest.delete(`/api/resumes/${submission.body.id}`)
    .set("X-CSRF-Token", guestCsrf.body.csrfToken);
  assert.equal(deleted.status, 204);
  assert.equal((await guest.get(`/api/resumes/${submission.body.id}`)).status, 404);

  const expiryAgent = request.agent(app);
  const expiryCsrf = await expiryAgent.get("/api/auth/csrf");
  assert.equal(expiryCsrf.status, 200);
  const expiryQuota = await expiryAgent.get("/api/resumes/quota");
  const guestCookie = expiryQuota.headers["set-cookie"]
    .find((cookie) => cookie.startsWith("rr_guest="))
    .split(";")[0]
    .split("=")[1];
  const guestIdentity = decodeURIComponent(guestCookie).split(".")[0];
  const expiredAt = new Date(Date.now() - 1_000);
  const expiredReport = await database.models.ResumeAnalysis.create({
    userId: null,
    originalFilename: "expired.pdf",
    overallScore: 70,
    scoreLabel: "GETTING THERE",
    heatDefault: "Medium",
    overallSummary: "Expired test report.",
    structuredResults: analysisResult(),
    sections: [{ id: "experience", heading: "EXPERIENCE", text: "Expired test content." }],
    aiProvider: "mock",
    aiModel: "postgres-integration",
    guestHash: hashGuestIdentity(guestIdentity),
    expiresAt: expiredAt,
  });
  assert.equal((await expiryAgent.get(`/api/resumes/${expiredReport.id}`)).status, 404);
  const oldAccount = await database.models.User.create({
    email: `retention-${crypto.randomUUID()}@example.test`,
    passwordHash: "legacy-password-hash",
    createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
    updatedAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
  });
  createdUserIds.push(oldAccount.id);
  const purged = await purgeExpiredGuestData(database);
  assert.ok(purged.reports >= 1);
  assert.equal(await database.models.ResumeAnalysis.findByPk(expiredReport.id), null);
  assert.ok(await database.models.User.findByPk(oldAccount.id), "registration must not purge an account after 24 hours");
});
