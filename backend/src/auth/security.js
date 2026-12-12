import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { AppError } from "../services/errors.js";

const ACCESS_TTL_SECONDS = 15 * 60;
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const COOKIE_NAMES = Object.freeze({
  access: "rr_access",
  refresh: "rr_refresh",
  csrf: "rr_csrf",
});

function secret(name, env = process.env) {
  const value = env[name];
  if (!value || value.startsWith("replace-with-") || value.length < 32) {
    throw new AppError(503, "AUTH_NOT_CONFIGURED", "Account security is not configured on this server.");
  }
  return value;
}

function base64url(value) {
  return Buffer.from(value).toString("base64url");
}

export function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

export function hashToken(token) {
  return createHmac("sha256", secret("JWT_REFRESH_SECRET")).update(token).digest("hex");
}

function signGuestIdentity(identity, env = process.env) {
  return createHmac("sha256", secret("GUEST_COOKIE_SECRET", env)).update(identity).digest("base64url");
}

export function getGuestIdentity(request, response, env = process.env) {
  const existing = readCookie(request, "rr_guest");
  if (existing) {
    const [identity, signature] = existing.split(".");
    if (identity && signature && constantTimeEqual(signature, signGuestIdentity(identity, env))) {
      return identity;
    }
  }
  const identity = randomBytes(32).toString("base64url");
  const value = `${identity}.${signGuestIdentity(identity, env)}`;
  response.append("Set-Cookie", serializeCookie("rr_guest", value, {
    httpOnly: true,
    maxAge: 30 * 24 * 60 * 60,
  }, env));
  return identity;
}

export function hashGuestIdentity(identity) {
  return hashToken(`guest:${identity}`);
}

export function deriveClaimToken(idempotencyKey, identity, env = process.env) {
  return createHmac("sha256", secret("CLAIM_TOKEN_SECRET", env))
    .update(`${identity}:${idempotencyKey}`)
    .digest("base64url");
}

export function hashClientIp(ip, env = process.env) {
  return createHmac("sha256", secret("IP_HASH_SECRET", env)).update(ip).digest("hex");
}

export function createAccessToken(userId, env = process.env, now = Date.now()) {
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({
    sub: userId,
    typ: "access",
    iss: "ai-resume-roaster",
    iat: Math.floor(now / 1000),
    exp: Math.floor(now / 1000) + ACCESS_TTL_SECONDS,
  }));
  const signature = createHmac("sha256", secret("JWT_ACCESS_SECRET", env))
    .update(`${header}.${payload}`)
    .digest("base64url");
  return `${header}.${payload}.${signature}`;
}

export function assertAuthSecrets(env = process.env) {
  secret("JWT_ACCESS_SECRET", env);
  secret("JWT_REFRESH_SECRET", env);
}

export function verifyAccessToken(token, env = process.env, now = Date.now()) {
  try {
    const [headerPart, payloadPart, signature] = token.split(".");
    if (!headerPart || !payloadPart || !signature) return null;
    const expected = createHmac("sha256", secret("JWT_ACCESS_SECRET", env))
      .update(`${headerPart}.${payloadPart}`)
      .digest("base64url");
    if (!constantTimeEqual(signature, expected)) return null;
    const header = JSON.parse(Buffer.from(headerPart, "base64url").toString("utf8"));
    const payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
    if (header.alg !== "HS256" || payload.typ !== "access" || payload.iss !== "ai-resume-roaster"
        || typeof payload.sub !== "string" || payload.exp <= Math.floor(now / 1000)) return null;
    return { id: payload.sub };
  } catch {
    return null;
  }
}

export function createRefreshToken() {
  return randomBytes(32).toString("base64url");
}

export function refreshExpiresAt(now = Date.now()) {
  return new Date(now + REFRESH_TTL_MS);
}

function serializeCookie(name, value, { httpOnly = true, maxAge = undefined } = {}, env = process.env) {
  const attributes = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "SameSite=Strict",
  ];
  if (httpOnly) attributes.push("HttpOnly");
  if (env.NODE_ENV === "production") attributes.push("Secure");
  if (maxAge !== undefined) attributes.push(`Max-Age=${maxAge}`);
  return attributes.join("; ");
}

export function setAuthCookies(response, { accessToken, refreshToken }, env = process.env) {
  response.append("Set-Cookie", serializeCookie(COOKIE_NAMES.access, accessToken, { maxAge: ACCESS_TTL_SECONDS }, env));
  response.append("Set-Cookie", serializeCookie(COOKIE_NAMES.refresh, refreshToken, { maxAge: REFRESH_TTL_MS / 1000 }, env));
}

export function setCsrfCookie(response, token, env = process.env) {
  response.append("Set-Cookie", serializeCookie(COOKIE_NAMES.csrf, token, { httpOnly: false, maxAge: REFRESH_TTL_MS / 1000 }, env));
}

export function clearAuthCookies(response, env = process.env) {
  clearSessionCookies(response, env);
  response.append("Set-Cookie", serializeCookie(COOKIE_NAMES.csrf, "", { maxAge: 0, httpOnly: false }, env));
}

export function clearSessionCookies(response, env = process.env) {
  for (const name of [COOKIE_NAMES.access, COOKIE_NAMES.refresh]) {
    response.append("Set-Cookie", serializeCookie(name, "", { maxAge: 0 }, env));
  }
}

export function readCookie(request, name) {
  const cookieHeader = request.headers.cookie || "";
  const encodedName = `${name}=`;
  for (const part of cookieHeader.split(";")) {
    const cookie = part.trim();
    if (cookie.startsWith(encodedName)) {
      try {
        return decodeURIComponent(cookie.slice(encodedName.length));
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function verifyCsrf(request) {
  const cookie = readCookie(request, COOKIE_NAMES.csrf);
  const header = request.get("x-csrf-token");
  return Boolean(cookie && header && constantTimeEqual(cookie, header));
}

export const authCookieNames = COOKIE_NAMES;
