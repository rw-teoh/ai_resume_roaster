import assert from "node:assert/strict";
import test from "node:test";
import { Op } from "sequelize";
import { getQuotaSnapshot, reserveAiUsage } from "../src/services/quotas.js";
import { AppError } from "../src/services/errors.js";

function fakeDatabase() {
  const rows = [];
  const matches = (row, where) => {
    if (where.userId !== undefined && row.userId !== where.userId) return false;
    if (where.ipHash !== undefined && row.ipHash !== where.ipHash) return false;
    if (where.guestHash !== undefined && row.guestHash !== where.guestHash) return false;
    if (where[Op.or] && !where[Op.or].some((condition) => matches(row, condition))) return false;
    if (where.createdAt) {
      if (where.createdAt[Op.gte] && row.createdAt < where.createdAt[Op.gte]) return false;
      if (where.createdAt[Op.lt] && row.createdAt >= where.createdAt[Op.lt]) return false;
    }
    if (where.status?.[Op.ne] && row.status === where.status[Op.ne]) return false;
    return true;
  };
  return {
    rows,
    sequelize: {
      async transaction(callback) {
        return callback({});
      },
      async query() {
        return [[]];
      },
    },
    models: {
      UsageEvent: {
        async count({ where }) {
          return rows.filter((row) => matches(row, where)).length;
        },
        async create(row) {
          const created = { ...row, async update(changes) { Object.assign(created, changes); return created; } };
          rows.push(created);
          return created;
        },
      },
    },
  };
}

function setQuotaEnvironment(t, values) {
  const old = {};
  for (const [key, value] of Object.entries(values)) {
    old[key] = process.env[key];
    process.env[key] = value;
  }
  t.after(() => {
    for (const key of Object.keys(values)) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
  });
}

test("guest quota counts either hashed IP or signed guest identity and resets at UTC midnight", async (t) => {
  setQuotaEnvironment(t, {
    IP_HASH_SECRET: "i".repeat(48),
    JWT_REFRESH_SECRET: "r".repeat(48),
    GUEST_DAILY_LIMIT: "2",
    USER_DAILY_LIMIT: "10",
    GLOBAL_DAILY_AI_LIMIT: "20",
  });
  const database = fakeDatabase();
  const now = new Date("2026-01-02T18:00:00.000Z");
  await reserveAiUsage({ database, userId: null, ip: "192.0.2.1", guestIdentity: "guest-one", now });
  const quota = await getQuotaSnapshot({
    database,
    userId: null,
    ipHash: database.rows[0].ipHash,
    guestHash: "different-browser",
    now,
  });
  assert.equal(quota.remaining, 1);
  assert.equal(quota.resetsAt, "2026-01-03T00:00:00.000Z");
});

test("guest and global daily caps reject requests before adding usage events", async (t) => {
  setQuotaEnvironment(t, {
    IP_HASH_SECRET: "i".repeat(48),
    JWT_REFRESH_SECRET: "r".repeat(48),
    GUEST_DAILY_LIMIT: "1",
    USER_DAILY_LIMIT: "10",
    GLOBAL_DAILY_AI_LIMIT: "10",
  });
  const database = fakeDatabase();
  const input = { database, userId: null, ip: "192.0.2.2", guestIdentity: "guest-two" };
  await reserveAiUsage(input);
  await assert.rejects(reserveAiUsage(input), (error) => error instanceof AppError && error.code === "GUEST_DAILY_LIMIT");
  assert.equal(database.rows.length, 1);
});

test("global daily cap prevents analyses across otherwise distinct guests", async (t) => {
  setQuotaEnvironment(t, {
    IP_HASH_SECRET: "i".repeat(48),
    JWT_REFRESH_SECRET: "r".repeat(48),
    GUEST_DAILY_LIMIT: "10",
    GLOBAL_DAILY_AI_LIMIT: "1",
  });
  const database = fakeDatabase();
  const now = new Date("2026-01-02T18:00:00.000Z");
  await reserveAiUsage({ database, userId: null, ip: "192.0.2.3", guestIdentity: "guest-three", now });
  await assert.rejects(
    reserveAiUsage({
      database,
      userId: null,
      ip: "192.0.2.4",
      guestIdentity: "guest-four",
      now,
    }),
    (error) => error instanceof AppError
      && error.code === "GLOBAL_DAILY_LIMIT"
      && error.message.includes("2026-01-03T00:00:00.000Z UTC"),
  );
  assert.equal(database.rows.length, 1);
});

test("account quota is counted separately from other users", async (t) => {
  setQuotaEnvironment(t, {
    USER_DAILY_LIMIT: "1",
    GLOBAL_DAILY_AI_LIMIT: "10",
  });
  const database = fakeDatabase();
  database.rows.push({ userId: "other-user", ipHash: "x", guestHash: null, createdAt: new Date() });
  const quota = await getQuotaSnapshot({
    database,
    userId: "target-user",
    ipHash: "x",
    guestHash: null,
  });
  assert.equal(quota.used, 0);
  assert.equal(quota.remaining, 1);
});

test("failed AI attempts release both daily and burst quota", async (t) => {
  setQuotaEnvironment(t, {
    IP_HASH_SECRET: "i".repeat(48),
    JWT_REFRESH_SECRET: "r".repeat(48),
    GUEST_DAILY_LIMIT: "1",
    GLOBAL_DAILY_AI_LIMIT: "1",
  });
  const database = fakeDatabase();
  const input = {
    database,
    userId: null,
    ip: "192.0.2.5",
    guestIdentity: "guest-five",
  };
  const reservation = await reserveAiUsage(input);

  await reservation.usageEvent.update({ status: "failed" });
  const quota = await getQuotaSnapshot({
    database,
    userId: null,
    ipHash: reservation.usageEvent.ipHash,
    guestHash: reservation.usageEvent.guestHash,
  });
  assert.equal(quota.remaining, 1);
  assert.equal(quota.globalRemaining, 1);
  const retry = await reserveAiUsage(input);
  assert.equal(database.rows.length, 2);
  assert.equal(retry.quota.remaining, 0);
});
