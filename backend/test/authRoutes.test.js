import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import express from "express";
import { Op } from "sequelize";
import request from "supertest";
import test from "node:test";
import { createAuthRouter } from "../routes/auth.js";
import { hashToken } from "../src/auth/security.js";
import { AppError } from "../src/services/errors.js";

const authEnvironment = {
  NODE_ENV: "test",
  JWT_ACCESS_SECRET: "a".repeat(48),
  JWT_REFRESH_SECRET: "b".repeat(48),
  IP_HASH_SECRET: "c".repeat(48),
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "test-resend-key",
  EMAIL_FROM: "auth@example.test",
  PUBLIC_APP_URL: "http://localhost:5173",
};
const managedEnvironmentKeys = [...Object.keys(authEnvironment), "REGISTRATION_DAILY_CAP_PER_IP"];
const originalEnvironment = Object.fromEntries(
  managedEnvironmentKeys.map((key) => [key, process.env[key]]),
);
Object.assign(process.env, authEnvironment);
process.env.REGISTRATION_DAILY_CAP_PER_IP = "5";
test.after(() => {
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});
const password = "A-strong-password-77";
const normalizedPasswordHash = (value) => createHash("sha256").update(value, "utf8").digest("hex");

function registerPayload(email = "reader@example.com") {
  return {
    email,
    fullName: "Reader Example",
    roleType: "Job seeker",
    experienceLevel: "0-2 years",
    password,
    confirmPassword: password,
  };
}

function createHarness({
  resolveMx = async () => [{ exchange: "mx.example.test" }],
  resolve4 = async () => ["192.0.2.1"],
  dnsTimeoutMs = 10,
  logger = { warn() {} },
  passwordResetAvailable = () => true,
} = {}) {
  const users = [];
  const sessions = [];
  const registrationEvents = [];
  let now = new Date("2026-12-12T12:00:00.000Z");
  const resetLinks = [];
  const makeRecord = (values, rows) => {
    const row = {
      ...values,
      id: values.id || crypto.randomUUID(),
      createdAt: values.createdAt || new Date(now),
      async update(changes) {
        Object.assign(row, changes);
        return row;
      },
      async destroy() {
        const index = rows.indexOf(row);
        if (index >= 0) rows.splice(index, 1);
      },
    };
    rows.push(row);
    return row;
  };
  const database = {
    sequelize: {
      transaction: async (callback) => callback({ LOCK: { UPDATE: "UPDATE" } }),
      query: async () => [[]],
    },
    models: {
      User: {
        create: async (values) => {
          if (users.some((user) => user.email === values.email)) {
            const error = new Error("duplicate");
            error.name = "SequelizeUniqueConstraintError";
            throw error;
          }
          return makeRecord(values, users);
        },
        findOne: async ({ where }) => users.find((user) => (
          Object.entries(where).every(([key, value]) => user[key] === value)
        )) || null,
        findByPk: async (id) => users.find((user) => user.id === id) || null,
        destroy: async ({ where }) => {
          const index = users.findIndex((user) => user.id === where.id);
          if (index < 0) return 0;
          users.splice(index, 1);
          return 1;
        },
      },
      Session: {
        create: async (values) => makeRecord(values, sessions),
        update: async (changes, { where }) => {
          const found = sessions.filter((session) => session.userId === where.userId);
          found.forEach((session) => Object.assign(session, changes));
          return [found.length];
        },
      },
      RegistrationEvent: {
        create: async (values) => makeRecord(values, registrationEvents),
        count: async ({ where }) => registrationEvents.filter((event) => (
          event.ipHash === where.ipHash
          && event.createdAt >= where.createdAt[Op.gte]
          && event.createdAt < where.createdAt[Op.lt]
        )).length,
      },
    },
  };
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use("/api/auth", createAuthRouter(database, {
    clock: () => new Date(now),
    resolveMx,
    resolve4,
    dnsTimeoutMs,
    logger,
    passwordResetAvailable,
    sendResetEmail: async ({ resetUrl }) => resetLinks.push(resetUrl),
  }));
  app.use((error, _request, response, _next) => {
    const status = error instanceof AppError ? error.status : 500;
    response.status(status).json({ code: error.code || "INTERNAL_ERROR", error: error.message });
  });
  return {
    app,
    users,
    sessions,
    registrationEvents,
    resetLinks,
    seedUser: async (email) => makeRecord({
      email,
      passwordHash: await bcrypt.hash(normalizedPasswordHash(password), 4),
    }, users),
    advance(milliseconds) {
      now = new Date(now.getTime() + milliseconds);
    },
  };
}

async function getCsrf(agent) {
  const response = await agent.get("/api/auth/csrf");
  assert.equal(response.status, 200);
  return response.body.csrfToken;
}

async function register(agent, csrfToken, email) {
  return agent.post("/api/auth/register")
    .set("X-CSRF-Token", csrfToken)
    .send(registerPayload(email));
}

test("registration trims/lower-cases valid email and signs the account in immediately", async () => {
  const harness = createHarness();
  const agent = request.agent(harness.app);
  const csrfToken = await getCsrf(agent);
  const response = await register(agent, csrfToken, "  Reader@Example.com ");

  assert.equal(response.status, 201, response.body.error);
  assert.equal(response.body.user.email, "reader@example.com");
  assert.equal(Object.hasOwn(response.body.user, "emailVerified"), false);
  assert.equal(response.body.emailSuggestion, undefined);
  assert.equal(harness.users.length, 1);
  assert.equal(harness.registrationEvents.length, 1);
  assert.equal(harness.sessions.length, 1);
  assert.ok(response.headers["set-cookie"].some((cookie) => /rr_access=.*HttpOnly/iu.test(cookie)));
  assert.equal((await agent.get("/api/auth/me")).body.user.email, "reader@example.com");
});

test("invalid email format returns a clear form error without creating an account", async () => {
  const harness = createHarness();
  const agent = request.agent(harness.app);
  const csrfToken = await getCsrf(agent);
  const response = await register(agent, csrfToken, "not-an-email");

  assert.equal(response.status, 400);
  assert.equal(response.body.error, "Enter a valid email address.");
  assert.equal(harness.users.length, 0);
});

test("a definitely nonexistent domain is rejected", async () => {
  const resolveMx = async () => {
    const error = new Error("NXDOMAIN");
    error.code = "ENOTFOUND";
    throw error;
  };
  const harness = createHarness({ resolveMx });
  const agent = request.agent(harness.app);
  const csrfToken = await getCsrf(agent);
  const response = await register(agent, csrfToken, "reader@does-not-exist.invalid");

  assert.equal(response.status, 400);
  assert.equal(response.body.code, "EMAIL_DOMAIN_INVALID");
  assert.match(response.body.error, /domain does not exist/u);
  assert.equal(harness.users.length, 0);
});

test("a domain without MX records falls back to its A record", async () => {
  const resolveMx = async () => {
    const error = new Error("No MX record");
    error.code = "ENODATA";
    throw error;
  };
  let aLookups = 0;
  const harness = createHarness({
    resolveMx,
    resolve4: async () => { aLookups += 1; return ["192.0.2.10"]; },
  });
  const agent = request.agent(harness.app);
  const csrfToken = await getCsrf(agent);
  const response = await register(agent, csrfToken, "reader@example.com");

  assert.equal(response.status, 201, response.body.error);
  assert.equal(aLookups, 1);
});

test("disposable domains are rejected before account creation", async () => {
  const harness = createHarness();
  const agent = request.agent(harness.app);
  const csrfToken = await getCsrf(agent);
  const response = await register(agent, csrfToken, "reader@mailinator.com");

  assert.equal(response.status, 400);
  assert.equal(response.body.code, "DISPOSABLE_EMAIL");
  assert.equal(harness.users.length, 0);
});

test("common domain typos return a non-blocking correction suggestion", async () => {
  const resolveMx = async () => {
    const error = new Error("NXDOMAIN");
    error.code = "ENOTFOUND";
    throw error;
  };
  const harness = createHarness({ resolveMx });
  const agent = request.agent(harness.app);
  const csrfToken = await getCsrf(agent);
  const response = await register(agent, csrfToken, "reader@gmial.com");

  assert.equal(response.status, 201, response.body.error);
  assert.equal(response.body.user.email, "reader@gmial.com");
  assert.equal(response.body.emailSuggestion, "reader@gmail.com");
  assert.equal(harness.sessions.length, 1);
});

test("DNS timeout allows registration and logs a warning", async () => {
  const warnings = [];
  const harness = createHarness({
    resolveMx: () => new Promise(() => {}),
    logger: { warn: (...values) => warnings.push(values) },
  });
  const agent = request.agent(harness.app);
  const csrfToken = await getCsrf(agent);
  const response = await register(agent, csrfToken, "reader@example.com");

  assert.equal(response.status, 201, response.body.error);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0][1].code, "DNS_TIMEOUT");
  assert.doesNotMatch(JSON.stringify(warnings), /reader@example.com/u);
});

test("registration applies a configurable persistent per-IP daily cap", async (t) => {
  const previousLimit = process.env.REGISTRATION_DAILY_CAP_PER_IP;
  process.env.REGISTRATION_DAILY_CAP_PER_IP = "1";
  t.after(() => { process.env.REGISTRATION_DAILY_CAP_PER_IP = previousLimit; });
  const harness = createHarness();
  const agent = request.agent(harness.app);
  const csrfToken = await getCsrf(agent);
  const first = await register(agent, csrfToken, "first@example.com");
  const second = await register(agent, csrfToken, "second@example.com");

  assert.equal(first.status, 201, first.body.error);
  assert.equal(second.status, 429);
  assert.equal(second.body.code, "REGISTRATION_DAILY_LIMIT");
  assert.equal(harness.users.length, 1);
  assert.equal(harness.registrationEvents.length, 1);
});

test("per-IP register and login burst limits remain enforced", async () => {
  const harness = createHarness();
  const agent = request.agent(harness.app);
  const csrfToken = await getCsrf(agent);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const invalid = await agent.post("/api/auth/register")
      .set("X-CSRF-Token", csrfToken)
      .set("X-Forwarded-For", "192.0.2.51")
      .send({});
    assert.equal(invalid.status, 400);
  }
  const registerLimited = await agent.post("/api/auth/register")
    .set("X-CSRF-Token", csrfToken)
    .set("X-Forwarded-For", "192.0.2.51")
    .send({});
  assert.equal(registerLimited.status, 429);
  assert.equal(registerLimited.body.code, "REGISTER_RATE_LIMIT");

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const invalid = await agent.post("/api/auth/login")
      .set("X-CSRF-Token", csrfToken)
      .set("X-Forwarded-For", "192.0.2.52")
      .send({ email: `user${attempt}@example.com`, password: "wrong" });
    assert.equal(invalid.status, 401);
  }
  const loginLimited = await agent.post("/api/auth/login")
    .set("X-CSRF-Token", csrfToken)
    .set("X-Forwarded-For", "192.0.2.52")
    .send({ email: "last@example.com", password: "wrong" });
  assert.equal(loginLimited.status, 429);
  assert.equal(loginLimited.body.code, "LOGIN_RATE_LIMIT");
});

test("legacy accounts remain able to log in without an email-verification state", async () => {
  const harness = createHarness();
  await harness.seedUser("existing@example.com");
  const agent = request.agent(harness.app);
  const csrfToken = await getCsrf(agent);
  const login = await agent.post("/api/auth/login")
    .set("X-CSRF-Token", csrfToken)
    .send({ email: "  EXISTING@example.com ", password });

  assert.equal(login.status, 200, login.body.error);
  assert.equal(login.body.user.email, "existing@example.com");
  assert.equal(Object.hasOwn(login.body.user, "emailVerified"), false);
  assert.equal(harness.sessions.length, 1);
});

test("password reset is unavailable without an email provider", async () => {
  const harness = createHarness({ passwordResetAvailable: () => false });
  const agent = request.agent(harness.app);
  const csrfToken = await getCsrf(agent);

  assert.deepEqual((await agent.get("/api/auth/capabilities")).body, { passwordResetAvailable: false });
  const response = await agent.post("/api/auth/password-reset")
    .set("X-CSRF-Token", csrfToken)
    .send({ email: "reader@example.com" });
  assert.equal(response.status, 503);
  assert.equal(response.body.code, "EMAIL_NOT_CONFIGURED");
});

test("password reset uses a single-use hashed email link and revokes existing sessions", async () => {
  const harness = createHarness();
  const user = await harness.seedUser("reader@example.com");
  const agent = request.agent(harness.app);
  const csrfToken = await getCsrf(agent);
  const login = await agent.post("/api/auth/login")
    .set("X-CSRF-Token", csrfToken)
    .send({ email: user.email, password });
  assert.equal(login.status, 200);
  assert.equal(harness.sessions.length, 1);

  const requested = await agent.post("/api/auth/password-reset")
    .set("X-CSRF-Token", csrfToken)
    .send({ email: user.email });
  assert.equal(requested.status, 200);
  assert.match(requested.body.message, /reset link has been sent/u);
  assert.equal(harness.resetLinks.length, 1);
  const token = new URL(harness.resetLinks[0]).searchParams.get("token");
  assert.ok(token);
  assert.equal(user.passwordResetTokenHash, hashToken(token));
  assert.notEqual(user.passwordResetTokenHash, token);

  const reset = await agent.post("/api/auth/password-reset/confirm")
    .set("X-CSRF-Token", csrfToken)
    .send({ token, password: "A-new-strong-password-88" });
  assert.equal(reset.status, 200, reset.body.error);
  assert.equal(reset.body.reset, true);
  assert.equal(user.passwordResetTokenHash, null);
  assert.ok(harness.sessions[0].revokedAt);

  const oldPassword = await agent.post("/api/auth/login")
    .set("X-CSRF-Token", csrfToken)
    .set("X-Forwarded-For", "192.0.2.61")
    .send({ email: user.email, password });
  assert.equal(oldPassword.status, 401);
  const newPassword = await agent.post("/api/auth/login")
    .set("X-CSRF-Token", csrfToken)
    .set("X-Forwarded-For", "192.0.2.62")
    .send({ email: user.email, password: "A-new-strong-password-88" });
  assert.equal(newPassword.status, 200, newPassword.body.error);

  const reusedLink = await agent.post("/api/auth/password-reset/confirm")
    .set("X-CSRF-Token", csrfToken)
    .send({ token, password: "A-third-strong-password-99" });
  assert.equal(reusedLink.status, 400);
  assert.equal(reusedLink.body.code, "PASSWORD_RESET_LINK_INVALID");
});

test("unknown password-reset addresses receive the same response and send no email", async () => {
  const harness = createHarness();
  const agent = request.agent(harness.app);
  const csrfToken = await getCsrf(agent);
  const response = await agent.post("/api/auth/password-reset")
    .set("X-CSRF-Token", csrfToken)
    .send({ email: "missing@example.com" });
  assert.equal(response.status, 200);
  assert.match(response.body.message, /If an account exists/u);
  assert.equal(harness.resetLinks.length, 0);
});
