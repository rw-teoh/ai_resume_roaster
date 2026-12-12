import { DataTypes } from "sequelize";

const nullableStringFields = {
  fullName: DataTypes.STRING(120),
  roleType: DataTypes.STRING(32),
  industry: DataTypes.STRING(120),
  experienceLevel: DataTypes.STRING(32),
  targetRole: DataTypes.STRING(120),
  country: DataTypes.STRING(80),
  verificationCodeHash: DataTypes.STRING(64),
  passwordResetCodeHash: DataTypes.STRING(64),
};
const nullableDateFields = [
  "verificationExpiresAt",
  "verificationSentAt",
  "verificationHourlyWindowAt",
  "passwordResetExpiresAt",
  "passwordResetSentAt",
  "passwordResetHourlyWindowAt",
];
const counterFields = [
  "verificationAttempts",
  "verificationHourlyCount",
  "passwordResetAttempts",
  "passwordResetHourlyCount",
];

export async function up(queryInterface) {
  for (const [name, type] of Object.entries(nullableStringFields)) {
    await queryInterface.addColumn("Users", name, { type, allowNull: true });
  }
  await queryInterface.addColumn("Users", "emailVerified", {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
  });
  for (const name of nullableDateFields) {
    await queryInterface.addColumn("Users", name, { type: DataTypes.DATE, allowNull: true });
  }
  for (const name of counterFields) {
    await queryInterface.addColumn("Users", name, {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    });
  }
  await queryInterface.sequelize.query('UPDATE "Users" SET "emailVerified" = true');
  await queryInterface.addIndex("Users", ["emailVerified", "createdAt"], {
    name: "users_verification_created_idx",
  });
}

export async function down(queryInterface) {
  await queryInterface.removeIndex("Users", "users_verification_created_idx");
  for (const name of [...counterFields, ...nullableDateFields, "emailVerified", ...Object.keys(nullableStringFields)]) {
    await queryInterface.removeColumn("Users", name);
  }
}
