import assert from "node:assert/strict";
import test from "node:test";
import {
  authCookieNames,
  clearAuthCookies,
  createAccessToken,
  createRefreshToken,
  hashToken,
  readCookie,
  setAuthCookies,
  setCsrfCookie,
  verifyAccessToken,
  verifyCsrf,
} from "../src/auth/security.js";
import { loginSchema, registerSchema } from "../routes/auth.js";

const authEnv = {
  JWT_ACCESS_SECRET: "a".repeat(48),
  JWT_REFRESH_SECRET: "b".repeat(48),
  NODE_ENV: "production",
};

test("access tokens are signed, short-lived, and reject tampering", () => {
  const now = Date.UTC(2026, 0, 1);
  const token = createAccessToken("user-id", authEnv, now);
  assert.deepEqual(verifyAccessToken(token, authEnv, now), { id: "user-id" });
  assert.equal(verifyAccessToken(`${token.slice(0, -1)}x`, authEnv, now), null);
  assert.equal(verifyAccessToken(token, authEnv, now + 16 * 60 * 1000), null);
});

test("refresh tokens are opaque and only their hash is suitable for storage", () => {
  const originalSecret = process.env.JWT_REFRESH_SECRET;
  process.env.JWT_REFRESH_SECRET = authEnv.JWT_REFRESH_SECRET;
  const token = createRefreshToken();
  assert.notEqual(token, hashToken(token));
  assert.equal(hashToken(token).length, 64);
  if (originalSecret === undefined) delete process.env.JWT_REFRESH_SECRET;
  else process.env.JWT_REFRESH_SECRET = originalSecret;
});

test("production cookies use Secure, HttpOnly, SameSite=Strict attributes", () => {
  const cookies = [];
  const response = { append: (_name, value) => cookies.push(value) };
  setAuthCookies(response, { accessToken: "access", refreshToken: "refresh" }, authEnv);
  setCsrfCookie(response, "csrf", authEnv);
  assert.equal(cookies.length, 3);
  assert.match(cookies[0], /Secure/u);
  assert.match(cookies[0], /HttpOnly/u);
  assert.match(cookies[0], /SameSite=Strict/u);
  assert.doesNotMatch(cookies[2], /HttpOnly/u);
  assert.match(cookies[2], /Secure/u);
});

test("cookie parser and double-submit CSRF check require matching cookie/header", () => {
  const request = {
    headers: { cookie: `${authCookieNames.csrf}=token-value` },
    get(name) {
      return name.toLowerCase() === "x-csrf-token" ? "token-value" : undefined;
    },
  };
  assert.equal(readCookie(request, authCookieNames.csrf), "token-value");
  assert.equal(verifyCsrf(request), true);
  request.get = () => "different";
  assert.equal(verifyCsrf(request), false);
});

test("registration validates matching strong passwords and normalizes email", () => {
  const parsed = registerSchema.parse({
    email: "  Person@Example.com ",
    fullName: "Example Person",
    roleType: "Job seeker",
    experienceLevel: "0-2 years",
    password: "A-strong-password-77",
    confirmPassword: "A-strong-password-77",
  });
  assert.equal(parsed.email, "person@example.com");
  assert.equal(registerSchema.safeParse({
    email: "person@example.com",
    fullName: "Example Person",
    roleType: "Job seeker",
    experienceLevel: "0-2 years",
    password: "password123",
    confirmPassword: "password123",
  }).success, false);
  assert.equal(registerSchema.safeParse({
    email: "person@example.com",
    fullName: "Example Person",
    roleType: "Job seeker",
    experienceLevel: "0-2 years",
    password: "A-strong-password-77",
    confirmPassword: "A-different-password-88",
  }).success, false);
});

test("login rejects malformed inputs", () => {
  assert.equal(loginSchema.safeParse({ email: "bad", password: "x" }).success, false);
  assert.equal(loginSchema.safeParse({ email: "a@example.com", password: "x", extra: true }).success, false);
});

test("clearing auth removes access, refresh, and CSRF cookies", () => {
  const cookies = [];
  clearAuthCookies({ append: (_name, value) => cookies.push(value) }, authEnv);
  assert.equal(cookies.length, 3);
  for (const name of Object.values(authCookieNames)) {
    assert.ok(cookies.some((cookie) => cookie.startsWith(`${name}=`) && cookie.includes("Max-Age=0")));
  }
});
