import { Op } from "sequelize";
import { AppError } from "./errors.js";
import { getGuestIdentity, hashClientIp, hashGuestIdentity } from "../auth/security.js";

const GLOBAL_QUOTA_LOCK = 844672;
const BURST_WINDOW_MS = 10 * 60 * 1000;
const BURST_LIMIT = 5;

function configuredLimit(name, fallback) {
  const value = Number(process.env[name] || fallback);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new AppError(500, "INVALID_QUOTA_CONFIGURATION", `The ${name} setting must be a positive integer.`);
  }
  return value;
}

function utcDayStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function nextResetAt(now = new Date()) {
  const reset = utcDayStart(now);
  reset.setUTCDate(reset.getUTCDate() + 1);
  return reset;
}

export async function getQuotaSnapshot({ database, userId, ipHash, guestHash, now = new Date(), transaction }) {
  const { UsageEvent } = database.models;
  const since = utcDayStart(now);
  const until = nextResetAt(now);
  const globalLimit = configuredLimit("GLOBAL_DAILY_AI_LIMIT", 500);
  const createdToday = { [Op.gte]: since, [Op.lt]: until };
  const countableStatus = { [Op.ne]: "failed" };
  const globalUsed = await UsageEvent.count({
    where: { createdAt: createdToday, status: countableStatus },
    transaction,
  });

  if (userId) {
    const limit = configuredLimit("USER_DAILY_LIMIT", 10);
    const used = await UsageEvent.count({
      where: { userId, createdAt: createdToday, status: countableStatus },
      transaction,
    });
    return { type: "user", used, limit, remaining: Math.max(0, limit - used), globalRemaining: Math.max(0, globalLimit - globalUsed), resetsAt: nextResetAt(now).toISOString() };
  }

  const limit = configuredLimit("GUEST_DAILY_LIMIT", 2);
  const used = await UsageEvent.count({
    where: {
      userId: null,
      createdAt: createdToday,
      status: countableStatus,
      [Op.or]: [{ ipHash }, { guestHash }],
    },
    transaction,
  });
  return { type: "guest", used, limit, remaining: Math.max(0, limit - used), globalRemaining: Math.max(0, globalLimit - globalUsed), resetsAt: nextResetAt(now).toISOString() };
}

export async function reserveAiUsage({ database, userId, ip, guestIdentity, now = new Date() }) {
  const ipHash = hashClientIp(ip);
  const guestHash = userId ? null : hashGuestIdentity(guestIdentity);
  const { UsageEvent } = database.models;
  const snapshot = await database.sequelize.transaction(async (transaction) => {
    await database.sequelize.query(
      "SELECT pg_advisory_xact_lock(:lockId)",
      { replacements: { lockId: GLOBAL_QUOTA_LOCK }, transaction },
    );
    const burstCount = await UsageEvent.count({
      where: {
        ipHash,
        status: { [Op.ne]: "failed" },
        createdAt: { [Op.gte]: new Date(now.getTime() - BURST_WINDOW_MS) },
      },
      transaction,
    });
    if (burstCount >= BURST_LIMIT) {
      throw new AppError(429, "ANALYSIS_BURST_LIMIT", "Too many uploads in a short time. Please wait a few minutes and try again.");
    }

    const current = await getQuotaSnapshot({ database, userId, ipHash, guestHash, now, transaction });
    if (current.globalRemaining <= 0) {
      throw new AppError(
        429,
        "GLOBAL_DAILY_LIMIT",
        `The editor has gone home for the night. The daily limit resets at ${nextResetAt(now).toISOString()} UTC.`,
      );
    }
    if (current.remaining <= 0) {
      const code = userId ? "USER_DAILY_LIMIT" : "GUEST_DAILY_LIMIT";
      const message = userId
        ? "You have used today's roasts. Come back after the daily reset."
        : "You have used today's guest roasts. Sign in to keep reports and get your account allowance.";
      throw new AppError(429, code, message);
    }

    const usageEvent = await UsageEvent.create({
      userId: userId || null,
      ipHash,
      guestHash,
      status: "pending",
      createdAt: now,
    }, { transaction });
    return { current, usageEvent };
  });

  const { current, usageEvent } = snapshot;
  return {
    quota: {
      ...current,
      used: current.used + 1,
      remaining: current.remaining - 1,
      globalRemaining: current.globalRemaining - 1,
    },
    usageEvent,
  };
}

export function quotaIdentity(request, response) {
  const guestIdentity = getGuestIdentity(request, response);
  const ip = request.ip || request.socket.remoteAddress || "unknown";
  return {
    ip,
    ipHash: hashClientIp(ip),
    guestIdentity,
    guestHash: hashGuestIdentity(guestIdentity),
  };
}
