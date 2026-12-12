import { DataTypes, Op } from "sequelize";

export async function up(queryInterface) {
  await queryInterface.addColumn("ResumeAnalyses", "guestHash", {
    type: DataTypes.STRING(64),
    allowNull: true,
  });
  await queryInterface.addColumn("ResumeAnalyses", "idempotencyKeyHash", {
    type: DataTypes.STRING(64),
    allowNull: true,
  });
  await queryInterface.addIndex("ResumeAnalyses", ["idempotencyKeyHash"], {
    unique: true,
    name: "resume_analyses_idempotency_hash_unique",
    where: { idempotencyKeyHash: { [Op.ne]: null } },
  });
  await queryInterface.addIndex("ResumeAnalyses", ["guestHash", "createdAt"], {
    name: "resume_analyses_guest_created_idx",
  });
  await queryInterface.addColumn("UsageEvents", "guestHash", {
    type: DataTypes.STRING(64),
    allowNull: true,
  });
  await queryInterface.addIndex("UsageEvents", ["guestHash", "createdAt"], {
    name: "usage_events_guest_created_idx",
  });
  await queryInterface.createTable("AnalysisRequests", {
    idempotencyKeyHash: { type: DataTypes.STRING(64), primaryKey: true, allowNull: false },
    userId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: "Users", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "CASCADE",
    },
    guestHash: { type: DataTypes.STRING(64), allowNull: true },
    analysisId: {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: "ResumeAnalyses", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "SET NULL",
    },
    status: { type: DataTypes.STRING(16), allowNull: false },
    expiresAt: { type: DataTypes.DATE, allowNull: true },
    createdAt: { type: DataTypes.DATE, allowNull: false },
    updatedAt: { type: DataTypes.DATE, allowNull: false },
  });
  await queryInterface.addIndex("AnalysisRequests", ["expiresAt"], {
    name: "analysis_requests_expires_at_idx",
  });
}

export async function down(queryInterface) {
  await queryInterface.removeIndex("AnalysisRequests", "analysis_requests_expires_at_idx");
  await queryInterface.dropTable("AnalysisRequests");
  await queryInterface.removeIndex("UsageEvents", "usage_events_guest_created_idx");
  await queryInterface.removeColumn("UsageEvents", "guestHash");
  await queryInterface.removeIndex("ResumeAnalyses", "resume_analyses_guest_created_idx");
  await queryInterface.removeIndex("ResumeAnalyses", "resume_analyses_idempotency_hash_unique");
  await queryInterface.removeColumn("ResumeAnalyses", "idempotencyKeyHash");
  await queryInterface.removeColumn("ResumeAnalyses", "guestHash");
}
