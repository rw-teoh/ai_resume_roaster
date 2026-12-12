import { DataTypes } from "sequelize";

const verificationColumns = {
  verificationCodeHash: { type: DataTypes.STRING(64), allowNull: true },
  verificationExpiresAt: { type: DataTypes.DATE, allowNull: true },
  verificationAttempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  verificationSentAt: { type: DataTypes.DATE, allowNull: true },
  verificationHourlyWindowAt: { type: DataTypes.DATE, allowNull: true },
  verificationHourlyCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
};

const passwordResetOtpColumns = {
  passwordResetCodeHash: { type: DataTypes.STRING(64), allowNull: true },
  passwordResetExpiresAt: { type: DataTypes.DATE, allowNull: true },
  passwordResetAttempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  passwordResetSentAt: { type: DataTypes.DATE, allowNull: true },
  passwordResetHourlyWindowAt: { type: DataTypes.DATE, allowNull: true },
  passwordResetHourlyCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
};

export async function up(queryInterface) {
  await queryInterface.sequelize.query('UPDATE "Users" SET "emailVerified" = true');
  await queryInterface.removeIndex("Users", "users_verification_created_idx");
  await queryInterface.removeColumn("Users", "emailVerified");
  for (const name of Object.keys(verificationColumns)) {
    await queryInterface.removeColumn("Users", name);
  }
  for (const name of Object.keys(passwordResetOtpColumns)) {
    await queryInterface.removeColumn("Users", name);
  }
  await queryInterface.addColumn("Users", "passwordResetTokenHash", {
    type: DataTypes.STRING(64),
    allowNull: true,
  });
  await queryInterface.addColumn("Users", "passwordResetTokenExpiresAt", {
    type: DataTypes.DATE,
    allowNull: true,
  });

  await queryInterface.createTable("RegistrationEvents", {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
    ipHash: { type: DataTypes.STRING(128), allowNull: false },
    createdAt: { type: DataTypes.DATE, allowNull: false },
  });
  await queryInterface.addIndex("RegistrationEvents", ["ipHash", "createdAt"], {
    name: "registration_events_ip_created_idx",
  });
}

export async function down(queryInterface) {
  await queryInterface.dropTable("RegistrationEvents");
  await queryInterface.removeColumn("Users", "passwordResetTokenExpiresAt");
  await queryInterface.removeColumn("Users", "passwordResetTokenHash");
  await queryInterface.addColumn("Users", "emailVerified", {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: true,
  });
  for (const [name, definition] of Object.entries(verificationColumns)) {
    await queryInterface.addColumn("Users", name, definition);
  }
  for (const [name, definition] of Object.entries(passwordResetOtpColumns)) {
    await queryInterface.addColumn("Users", name, definition);
  }
  await queryInterface.addIndex("Users", ["emailVerified", "createdAt"], {
    name: "users_verification_created_idx",
  });
}
