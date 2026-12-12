import assert from "node:assert/strict";
import test from "node:test";
import * as migration from "../migrations/202612090001-create-core-tables.js";
import * as guestMigration from "../migrations/202612100001-add-guest-and-idempotency-fields.js";
import * as truncationMigration from "../migrations/202612100002-add-extraction-truncation-flag.js";
import * as usageStatusMigration from "../migrations/202612100003-add-usage-event-status.js";
import * as extractionLimitMigration from "../migrations/202612120001-add-extraction-character-limit.js";
import * as fingerprintMigration from "../migrations/202612120002-add-content-fingerprints.js";
import * as accountMigration from "../migrations/202612120003-add-account-verification-and-profile.js";
import * as emailCleanupMigration from "../migrations/202612120004-remove-email-verification-and-add-registration-cap.js";

test("core migration creates the required tables, relationships, and indexes", async () => {
  const tables = new Map();
  const indexes = [];
  const queryInterface = {
    async createTable(name, columns) {
      tables.set(name, columns);
    },
    async addIndex(table, fields, options) {
      indexes.push({ table, fields, options });
    },
    async dropTable(name) {
      tables.delete(name);
    },
  };

  await migration.up(queryInterface);
  assert.deepEqual([...tables.keys()], ["Users", "Sessions", "ResumeAnalyses", "UsageEvents"]);
  assert.equal(tables.get("ResumeAnalyses").structuredResults.allowNull, false);
  assert.equal(tables.get("ResumeAnalyses").sections.allowNull, false);
  assert.equal(tables.get("Sessions").userId.onDelete, "CASCADE");
  assert.ok(indexes.some((index) => index.options.name === "resume_analyses_user_created_idx"));

  await migration.down(queryInterface);
  assert.equal(tables.size, 0);
});

test("guest and idempotency migration adds ownership, expiry, and request tracking", async () => {
  const columns = [];
  const indexes = [];
  const tables = new Map();
  const queryInterface = {
    async addColumn(table, name, definition) {
      columns.push({ table, name, definition });
    },
    async addIndex(table, fields, options) {
      indexes.push({ table, fields, options });
    },
    async createTable(name, definition) {
      tables.set(name, definition);
    },
    async removeIndex() {},
    async removeColumn() {},
    async dropTable(name) {
      tables.delete(name);
    },
  };
  await guestMigration.up(queryInterface);
  assert.deepEqual(columns.map(({ table, name }) => `${table}.${name}`), [
    "ResumeAnalyses.guestHash",
    "ResumeAnalyses.idempotencyKeyHash",
    "UsageEvents.guestHash",
  ]);
  assert.equal(tables.get("AnalysisRequests").status.allowNull, false);
  assert.ok(indexes.some(({ options }) => options.name === "resume_analyses_idempotency_hash_unique"));
  await guestMigration.down(queryInterface);
  assert.equal(tables.size, 0);
});

test("truncation migration persists whether extracted text was capped", async () => {
  let addedColumn;
  const queryInterface = {
    async addColumn(table, name, definition) {
      addedColumn = { table, name, definition };
    },
    async removeColumn(table, name) {
      assert.equal(table, "ResumeAnalyses");
      assert.equal(name, "extractionTruncated");
    },
  };

  await truncationMigration.up(queryInterface);
  assert.equal(addedColumn.table, "ResumeAnalyses");
  assert.equal(addedColumn.name, "extractionTruncated");
  assert.equal(addedColumn.definition.allowNull, false);
  assert.equal(addedColumn.definition.defaultValue, false);
  await truncationMigration.down(queryInterface);
});

test("extraction cap migration stores the cap used for each report", async () => {
  let addedColumn;
  const queryInterface = {
    async addColumn(table, name, definition) {
      addedColumn = { table, name, definition };
    },
    async removeColumn(table, name) {
      assert.equal(table, "ResumeAnalyses");
      assert.equal(name, "extractionCharacterLimit");
    },
  };
  await extractionLimitMigration.up(queryInterface);
  assert.equal(addedColumn.table, "ResumeAnalyses");
  assert.equal(addedColumn.name, "extractionCharacterLimit");
  assert.equal(addedColumn.definition.allowNull, true);
  await extractionLimitMigration.down(queryInterface);
});

test("content fingerprint migration stores report hashes and serializes active duplicates", async () => {
  const columns = [];
  const indexes = [];
  const queryInterface = {
    async addColumn(table, name, definition) {
      columns.push({ table, name, definition });
    },
    async addIndex(table, fields, options) {
      indexes.push({ table, fields, options });
    },
    async removeIndex() {},
    async removeColumn() {},
  };
  await fingerprintMigration.up(queryInterface);
  assert.deepEqual(columns.map(({ table, name }) => `${table}.${name}`), [
    "ResumeAnalyses.contentDigest",
    "ResumeAnalyses.contentFingerprint",
    "AnalysisRequests.contentFingerprint",
  ]);
  assert.ok(indexes.some(({ options }) => options.name === "analysis_requests_active_content_fingerprint_unique"
    && options.where.status === "in_progress"));
  await fingerprintMigration.down(queryInterface);
});

test("account migration adds profile fields for the later email-policy migration", async () => {
  const columns = [];
  const indexes = [];
  const queryInterface = {
    sequelize: { async query() {} },
    async addColumn(table, name, definition) {
      columns.push({ table, name, definition });
    },
    async addIndex(table, fields, options) {
      indexes.push({ table, fields, options });
    },
    async removeIndex() {},
    async removeColumn() {},
  };
  await accountMigration.up(queryInterface);
  assert.ok(columns.some(({ name }) => name === "experienceLevel"));
  assert.ok(columns.some(({ name }) => name === "fullName"));
  assert.ok(indexes.some(({ options }) => options.name === "users_verification_created_idx"));
  await accountMigration.down(queryInterface);
});

test("email policy migration promotes legacy accounts, removes OTP fields, and adds reset-link and signup-cap storage", async () => {
  const addedColumns = [];
  const removedColumns = [];
  const indexes = [];
  const tables = [];
  const queries = [];
  const queryInterface = {
    sequelize: { async query(sql) { queries.push(sql); } },
    async removeIndex(table, name) { indexes.push({ operation: "remove", table, name }); },
    async removeColumn(table, name) { removedColumns.push(`${table}.${name}`); },
    async addColumn(table, name, definition) { addedColumns.push({ table, name, definition }); },
    async createTable(name, definition) { tables.push({ name, definition }); },
    async addIndex(table, fields, options) { indexes.push({ operation: "add", table, fields, options }); },
    async dropTable(name) { tables.push({ operation: "drop", name }); },
  };
  await emailCleanupMigration.up(queryInterface);
  assert.match(queries[0], /UPDATE "Users" SET "emailVerified" = true/u);
  assert.ok(removedColumns.includes("Users.emailVerified"));
  assert.ok(removedColumns.includes("Users.verificationCodeHash"));
  assert.ok(removedColumns.includes("Users.passwordResetCodeHash"));
  assert.ok(addedColumns.some(({ name }) => name === "passwordResetTokenHash"));
  assert.ok(addedColumns.some(({ name }) => name === "passwordResetTokenExpiresAt"));
  assert.ok(tables.some(({ name }) => name === "RegistrationEvents"));
  assert.ok(indexes.some(({ options }) => options?.name === "registration_events_ip_created_idx"));
  await emailCleanupMigration.down(queryInterface);
  assert.ok(tables.some(({ operation, name }) => operation === "drop" && name === "RegistrationEvents"));
});

test("usage status migration defaults existing and new events to quota-counted", async () => {
  let addedColumn;
  const queryInterface = {
    async addColumn(table, name, definition) {
      addedColumn = { table, name, definition };
    },
    async removeColumn(table, name) {
      assert.equal(table, "UsageEvents");
      assert.equal(name, "status");
    },
  };

  await usageStatusMigration.up(queryInterface);
  assert.equal(addedColumn.table, "UsageEvents");
  assert.equal(addedColumn.name, "status");
  assert.equal(addedColumn.definition.allowNull, false);
  assert.equal(addedColumn.definition.defaultValue, "completed");
  await usageStatusMigration.down(queryInterface);
});
