import { DataTypes, Op } from "sequelize";

export async function up(queryInterface) {
  await queryInterface.createTable("Users", {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
    email: { type: DataTypes.STRING(320), allowNull: false },
    passwordHash: { type: DataTypes.STRING(255), allowNull: false },
    createdAt: { type: DataTypes.DATE, allowNull: false },
    updatedAt: { type: DataTypes.DATE, allowNull: false },
    deletedAt: { type: DataTypes.DATE, allowNull: true },
  });
  await queryInterface.addIndex("Users", ["email"], { unique: true, name: "users_email_unique" });

  await queryInterface.createTable("Sessions", {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
    userId: {
      type: DataTypes.UUID,
      allowNull: false,
      references: { model: "Users", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "CASCADE",
    },
    tokenHash: { type: DataTypes.STRING(128), allowNull: false },
    expiresAt: { type: DataTypes.DATE, allowNull: false },
    revokedAt: { type: DataTypes.DATE, allowNull: true },
    userAgent: { type: DataTypes.STRING(512), allowNull: true },
    createdAt: { type: DataTypes.DATE, allowNull: false },
  });
  await queryInterface.addIndex("Sessions", ["tokenHash"], { unique: true, name: "sessions_token_hash_unique" });
  await queryInterface.addIndex("Sessions", ["userId"], { name: "sessions_user_id_idx" });

  await queryInterface.createTable("ResumeAnalyses", {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
    userId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: "Users", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "CASCADE",
    },
    originalFilename: { type: DataTypes.STRING(255), allowNull: false },
    overallScore: { type: DataTypes.INTEGER, allowNull: false },
    scoreLabel: { type: DataTypes.STRING(32), allowNull: false },
    heatDefault: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "Medium" },
    overallSummary: { type: DataTypes.STRING(300), allowNull: false },
    structuredResults: { type: DataTypes.JSONB, allowNull: false },
    sections: { type: DataTypes.JSONB, allowNull: false },
    jobDescriptionProvided: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    aiProvider: { type: DataTypes.STRING(32), allowNull: false },
    aiModel: { type: DataTypes.STRING(128), allowNull: false },
    claimTokenHash: { type: DataTypes.STRING(128), allowNull: true },
    expiresAt: { type: DataTypes.DATE, allowNull: true },
    createdAt: { type: DataTypes.DATE, allowNull: false },
    updatedAt: { type: DataTypes.DATE, allowNull: false },
  });
  await queryInterface.addIndex("ResumeAnalyses", ["userId", { attribute: "createdAt", order: "DESC" }], {
    name: "resume_analyses_user_created_idx",
  });
  await queryInterface.addIndex("ResumeAnalyses", ["claimTokenHash"], {
    unique: true,
    name: "resume_analyses_claim_token_hash_unique",
    where: { claimTokenHash: { [Op.ne]: null } },
  });
  await queryInterface.addIndex("ResumeAnalyses", ["expiresAt"], { name: "resume_analyses_expires_at_idx" });

  await queryInterface.createTable("UsageEvents", {
    id: { type: DataTypes.UUID, primaryKey: true, allowNull: false },
    userId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: "Users", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "CASCADE",
    },
    ipHash: { type: DataTypes.STRING(128), allowNull: false },
    createdAt: { type: DataTypes.DATE, allowNull: false },
  });
  await queryInterface.addIndex("UsageEvents", ["ipHash", "createdAt"], { name: "usage_events_ip_created_idx" });
  await queryInterface.addIndex("UsageEvents", ["userId", "createdAt"], { name: "usage_events_user_created_idx" });
}

export async function down(queryInterface) {
  await queryInterface.dropTable("UsageEvents");
  await queryInterface.dropTable("ResumeAnalyses");
  await queryInterface.dropTable("Sessions");
  await queryInterface.dropTable("Users");
}
