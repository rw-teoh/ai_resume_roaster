import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { Router } from "express";
import { Op } from "sequelize";
import { z } from "zod";
import { AppError } from "../src/services/errors.js";
import {
  createPasswordResetUrl,
  isPasswordResetConfigured,
  sendPasswordResetEmail,
} from "../src/services/email.js";
import { normalizeEmail, validateEmailDomain } from "../src/auth/emailValidation.js";
import {
  authCookieNames,
  assertAuthSecrets,
  clearAuthCookies,
  clearSessionCookies,
  createAccessToken,
  createRefreshToken,
  hashClientIp,
  hashToken,
  readCookie,
  refreshExpiresAt,
  setAuthCookies,
  setCsrfCookie,
  verifyAccessToken,
  verifyCsrf,
} from "../src/auth/security.js";

const ROLE_TYPES = ["Student", "Employee", "Job seeker", "Freelancer", "Career changer", "Other"];
const EXPERIENCE_LEVELS = ["Student/no experience", "0-2 years", "3-5 years", "6-10 years", "10+ years"];
const PASSWORD_RESET_TOKEN_LIFETIME_MS = 10 * 60 * 1000;
const EMAIL_WINDOW_MS = 15 * 60 * 1000;
const PASSWORD_RESET_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_REGISTRATION_DAILY_CAP_PER_IP = 5;
const disposableDomains = new Set([
  "10minutemail.com",
  "dispostable.com",
  "fakeinbox.com",
  "guerrillamail.com",
  "mailinator.com",
  "sharklasers.com",
  "temp-mail.org",
  "tempmail.com",
  "trashmail.com",
  "yopmail.com",
]);

const emailSchema = z.string()
  .trim()
  .max(320, "Enter an email address under 320 characters.")
  .email("Enter a valid email address.")
  .transform(normalizeEmail);
const passwordSchema = z.string().min(10).max(128).refine(
  (password) => !new Set([
    "password123", "password1234", "qwerty12345", "letmein1234",
    "welcome1234", "iloveyou1234", "admin123456",
  ]).has(password.toLowerCase()),
  "Choose a less common password.",
);
const registerSchema = z.object({
  email: emailSchema,
  fullName: z.string().trim().min(1).max(120),
  roleType: z.enum(ROLE_TYPES),
  industry: z.string().trim().max(120).optional().default(""),
  experienceLevel: z.enum(EXPERIENCE_LEVELS),
  targetRole: z.string().trim().max(120).optional().default(""),
  country: z.string().trim().max(80).optional().default(""),
  password: passwordSchema,
  confirmPassword: z.string(),
}).strict().refine((body) => body.password === body.confirmPassword, {
  path: ["confirmPassword"],
  message: "Passwords do not match.",
});
const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
}).strict();
const profileSchema = z.object({
  fullName: z.string().trim().min(1).max(120).nullable().optional(),
  roleType: z.enum(ROLE_TYPES).nullable().optional(),
  industry: z.string().trim().max(120).nullable().optional(),
  experienceLevel: z.enum(EXPERIENCE_LEVELS).nullable().optional(),
  targetRole: z.string().trim().max(120).nullable().optional(),
  country: z.string().trim().max(80).nullable().optional(),
}).strict();
const passwordResetRequestSchema = z.object({ email: emailSchema }).strict();
const passwordResetSchema = z.object({
  token: z.string().min(32).max(128),
  password: passwordSchema,
}).strict();

const dummyPasswordHash = bcrypt.hash("not-a-real-user-password", 12);
const loginRateWindows = new Map();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName || "",
    roleType: user.roleType || null,
    industry: user.industry || "",
    experienceLevel: user.experienceLevel || null,
    targetRole: user.targetRole || "",
    country: user.country || "",
  };
}

function registrationDailyCap(env = process.env) {
  const value = env.REGISTRATION_DAILY_CAP_PER_IP;
  if (value === undefined || value === "") return DEFAULT_REGISTRATION_DAILY_CAP_PER_IP;
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw new AppError(503, "REGISTRATION_LIMIT_CONFIG", "The registration daily cap is not configured correctly.");
  }
  return limit;
}

function utcDayRange(now) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return { start, end };
}

function createRateLimiter(limit, windowMs, code, message, now = Date.now) {
  const windows = new Map();
  return (request, _response, next) => {
    const ip = request.ip || request.socket.remoteAddress || "unknown";
    const currentTime = now();
    const record = windows.get(ip);
    if (record && record.resetAt > currentTime && record.count >= limit) {
      next(new AppError(429, code, message));
      return;
    }
    windows.set(ip, record && record.resetAt > currentTime
      ? { ...record, count: record.count + 1 }
      : { count: 1, resetAt: currentTime + windowMs });
    if (windows.size > 2_000) {
      for (const [key, entry] of windows) {
        if (entry.resetAt <= currentTime) windows.delete(key);
      }
    }
    next();
  };
}

function hashPasswordInput(password) {
  return createHash("sha256").update(password, "utf8").digest("hex");
}

function checkLoginRateLimit(request) {
  const now = Date.now();
  const ip = request.ip || request.socket.remoteAddress || "unknown";
  const record = loginRateWindows.get(ip);
  if (!record || record.resetAt <= now) {
    loginRateWindows.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    if (loginRateWindows.size > 2_000) {
      for (const [key, entry] of loginRateWindows) {
        if (entry.resetAt <= now) loginRateWindows.delete(key);
      }
    }
    return;
  }
  if (record.count >= LOGIN_MAX_ATTEMPTS) {
    throw new AppError(429, "LOGIN_RATE_LIMIT", "Too many sign-in attempts. Please wait and try again.");
  }
  record.count += 1;
}

function parseBody(schema, body) {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new AppError(400, "INVALID_INPUT", result.error.issues[0]?.message || "Check the submitted information.");
  }
  return result.data;
}

function requireCsrf(request) {
  if (!verifyCsrf(request)) {
    throw new AppError(403, "CSRF_FAILED", "Refresh the page and try again.");
  }
}

function ensureDatabase(database) {
  if (!database) {
    throw new AppError(503, "DATABASE_UNAVAILABLE", "Accounts are unavailable until the database is configured.");
  }
}

async function createSession(database, userId, request, transaction) {
  const accessToken = createAccessToken(userId);
  const refreshToken = createRefreshToken();
  await database.models.Session.create({
    userId,
    tokenHash: hashToken(refreshToken),
    expiresAt: refreshExpiresAt(),
    revokedAt: null,
    userAgent: String(request.get("user-agent") || "").slice(0, 512) || null,
  }, { transaction });
  return { accessToken, refreshToken };
}

export function createAuthMiddleware(database) {
  return async (request, _response, next) => {
    try {
      ensureDatabase(database);
      const accessToken = readCookie(request, authCookieNames.access);
      const identity = accessToken && verifyAccessToken(accessToken);
      if (!identity) throw new AppError(401, "UNAUTHENTICATED", "Sign in to continue.");
      const user = await database.models.User.findByPk(identity.id);
      if (!user) throw new AppError(401, "UNAUTHENTICATED", "Sign in to continue.");
      request.user = publicUser(user);
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function createOptionalAuthMiddleware(database) {
  return async (request, _response, next) => {
    try {
      const accessToken = readCookie(request, authCookieNames.access);
      const refreshToken = readCookie(request, authCookieNames.refresh);
      if (!accessToken && !refreshToken) {
        next();
        return;
      }
      const identity = accessToken && verifyAccessToken(accessToken);
      if (!identity || !database) throw new AppError(401, "UNAUTHENTICATED", "Your session expired. Sign in again.");
      const user = await database.models.User.findByPk(identity.id);
      if (!user) throw new AppError(401, "UNAUTHENTICATED", "Your session expired. Sign in again.");
      request.user = publicUser(user);
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function createAuthRouter(database, {
  sendResetEmail = sendPasswordResetEmail,
  passwordResetAvailable = isPasswordResetConfigured,
  resolveMx,
  resolve4,
  dnsTimeoutMs,
  logger = console,
  clock = () => new Date(),
} = {}) {
  const router = Router();
  const authenticate = createAuthMiddleware(database);
  const rateLimitNow = () => clock().getTime();
  const registerLimiter = createRateLimiter(5, EMAIL_WINDOW_MS, "REGISTER_RATE_LIMIT", "Too many registration attempts. Please wait and try again.", rateLimitNow);
  const resetLimiter = createRateLimiter(5, PASSWORD_RESET_WINDOW_MS, "PASSWORD_RESET_RATE_LIMIT", "Too many password reset requests. Try again later.", rateLimitNow);
  const resetConfirmLimiter = createRateLimiter(10, EMAIL_WINDOW_MS, "PASSWORD_RESET_CONFIRM_RATE_LIMIT", "Too many reset attempts. Try again later.", rateLimitNow);
  const dailyRegistrationCap = registrationDailyCap();

  router.get("/csrf", (_request, response) => {
    const token = randomBytes(32).toString("base64url");
    setCsrfCookie(response, token);
    response.json({ csrfToken: token });
  });

  router.get("/capabilities", (_request, response) => {
    response.json({ passwordResetAvailable: passwordResetAvailable() });
  });

  router.post("/register", registerLimiter, async (request, response, next) => {
    try {
      ensureDatabase(database);
      requireCsrf(request);
      assertAuthSecrets();
      const input = parseBody(registerSchema, request.body);
      const emailDomain = input.email.split("@").at(-1);
      const configuredDisposable = new Set((process.env.DISPOSABLE_EMAIL_DOMAINS || "")
        .split(",").map((domain) => domain.trim().toLowerCase()).filter(Boolean));
      if (disposableDomains.has(emailDomain) || configuredDisposable.has(emailDomain)) {
        throw new AppError(400, "DISPOSABLE_EMAIL", "Use a permanent email address to create an account.");
      }
      const passwordHash = await bcrypt.hash(hashPasswordInput(input.password), 12);
      const emailSuggestion = await validateEmailDomain(input.email, {
        resolveMx,
        resolve4,
        timeoutMs: dnsTimeoutMs,
        logger,
      });
      const ip = request.ip || request.socket.remoteAddress || "unknown";
      const ipHash = hashClientIp(ip);
      const now = clock();
      const { start, end } = utcDayRange(now);
      const registration = await database.sequelize.transaction(async (transaction) => {
        await database.sequelize.query(
          "SELECT pg_advisory_xact_lock(hashtext(:registrationIpHash)::bigint)",
          { replacements: { registrationIpHash: ipHash }, transaction },
        );
        const registrationsToday = await database.models.RegistrationEvent.count({
          where: { ipHash, createdAt: { [Op.gte]: start, [Op.lt]: end } },
          transaction,
        });
        if (registrationsToday >= dailyRegistrationCap) {
          throw new AppError(429, "REGISTRATION_DAILY_LIMIT", "This network has reached its daily account-creation limit. Try again tomorrow.");
        }
        const user = await database.models.User.create({
          email: input.email,
          passwordHash,
          fullName: input.fullName,
          roleType: input.roleType,
          industry: input.industry || null,
          experienceLevel: input.experienceLevel,
          targetRole: input.targetRole || null,
          country: input.country || null,
        }, { transaction });
        await database.models.RegistrationEvent.create({ ipHash, createdAt: now }, { transaction });
        const tokens = await createSession(database, user.id, request, transaction);
        return { user, tokens };
      });
      setAuthCookies(response, registration.tokens);
      response.status(201).json({
        user: publicUser(registration.user),
        ...(emailSuggestion ? { emailSuggestion } : {}),
      });
    } catch (error) {
      if (error?.name === "SequelizeUniqueConstraintError") {
        next(new AppError(409, "EMAIL_ALREADY_REGISTERED", "An account with that email already exists."));
        return;
      }
      next(error);
    }
  });

  router.post("/login", async (request, response, next) => {
    try {
      ensureDatabase(database);
      requireCsrf(request);
      assertAuthSecrets();
      checkLoginRateLimit(request);
      const input = parseBody(loginSchema, request.body);
      const user = await database.models.User.findOne({ where: { email: input.email } });
      const fallbackHash = await dummyPasswordHash;
      const passwordMatches = await bcrypt.compare(hashPasswordInput(input.password), user?.passwordHash || fallbackHash);
      if (!user || !passwordMatches) {
        throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
      }
      setAuthCookies(response, await createSession(database, user.id, request));
      response.json({ user: publicUser(user) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/logout", async (request, response, next) => {
    try {
      requireCsrf(request);
      const refreshToken = readCookie(request, authCookieNames.refresh);
      if (refreshToken && database) {
        await database.models.Session.update(
          { revokedAt: new Date() },
          { where: { tokenHash: hashToken(refreshToken), revokedAt: null } },
        );
      }
      clearAuthCookies(response);
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  router.post("/refresh", async (request, response, next) => {
    try {
      ensureDatabase(database);
      requireCsrf(request);
      const refreshToken = readCookie(request, authCookieNames.refresh);
      if (!refreshToken) throw new AppError(401, "UNAUTHENTICATED", "Sign in to continue.");
      const sessionCookieHash = hashToken(refreshToken);
      const tokens = await database.sequelize.transaction(async (transaction) => {
        const session = await database.models.Session.findOne({
          where: { tokenHash: sessionCookieHash, revokedAt: null },
          transaction,
          lock: transaction.LOCK.UPDATE,
        });
        if (!session || session.expiresAt <= new Date()) {
          throw new AppError(401, "UNAUTHENTICATED", "Your session expired. Sign in again.");
        }
        const user = await database.models.User.findByPk(session.userId, { transaction });
        if (!user) throw new AppError(401, "UNAUTHENTICATED", "Sign in to continue.");
        const [revokedCount] = await database.models.Session.update(
          { revokedAt: new Date() },
          { where: { id: session.id, revokedAt: null }, transaction },
        );
        if (revokedCount !== 1) throw new AppError(401, "UNAUTHENTICATED", "Your session was already refreshed.");
        return createSession(database, user.id, request, transaction);
      });
      setAuthCookies(response, tokens);
      response.json({ ok: true });
    } catch (error) {
      if (error instanceof AppError && error.code === "UNAUTHENTICATED") clearSessionCookies(response);
      next(error);
    }
  });

  router.post("/password-reset", resetLimiter, async (request, response, next) => {
    try {
      ensureDatabase(database);
      requireCsrf(request);
      if (!passwordResetAvailable()) {
        throw new AppError(503, "EMAIL_NOT_CONFIGURED", "Password reset is unavailable until email delivery is configured.");
      }
      const input = parseBody(passwordResetRequestSchema, request.body);
      const user = await database.models.User.findOne({ where: { email: input.email } });
      if (user) {
        const now = clock();
        const token = randomBytes(32).toString("base64url");
        await user.update({
          passwordResetTokenHash: hashToken(token),
          passwordResetTokenExpiresAt: new Date(now.getTime() + PASSWORD_RESET_TOKEN_LIFETIME_MS),
        });
        try {
          await sendResetEmail({
            to: user.email,
            resetUrl: createPasswordResetUrl(token),
          });
        } catch (error) {
          await user.update({ passwordResetTokenHash: null, passwordResetTokenExpiresAt: null });
          throw error;
        }
      }
      response.json({ message: "If an account exists, a password reset link has been sent." });
    } catch (error) {
      next(error);
    }
  });

  router.post("/password-reset/confirm", resetConfirmLimiter, async (request, response, next) => {
    try {
      ensureDatabase(database);
      requireCsrf(request);
      const input = parseBody(passwordResetSchema, request.body);
      const user = await database.models.User.findOne({
        where: { passwordResetTokenHash: hashToken(input.token) },
      });
      if (!user || !user.passwordResetTokenExpiresAt
          || new Date(user.passwordResetTokenExpiresAt) <= clock()) {
        throw new AppError(400, "PASSWORD_RESET_LINK_INVALID", "This reset link is invalid or expired. Request a new link.");
      }
      await user.update({
        passwordHash: await bcrypt.hash(hashPasswordInput(input.password), 12),
        passwordResetTokenHash: null,
        passwordResetTokenExpiresAt: null,
      });
      await database.models.Session.update(
        { revokedAt: clock() },
        { where: { userId: user.id, revokedAt: null } },
      );
      response.json({ reset: true });
    } catch (error) {
      next(error);
    }
  });

  router.get("/me", authenticate, (request, response) => {
    response.json({ user: request.user });
  });

  router.patch("/me/profile", authenticate, async (request, response, next) => {
    try {
      requireCsrf(request);
      const input = parseBody(profileSchema, request.body);
      const user = await database.models.User.findByPk(request.user.id);
      await user.update(input);
      response.json({ user: publicUser(user) });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/account", authenticate, async (request, response, next) => {
    try {
      requireCsrf(request);
      await database.models.User.destroy({ where: { id: request.user.id }, force: true });
      clearAuthCookies(response);
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export { registerSchema, loginSchema };
