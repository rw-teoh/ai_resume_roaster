import { DataTypes, Op } from "sequelize";

export async function up(queryInterface) {
  await queryInterface.addColumn("ResumeAnalyses", "contentDigest", {
    type: DataTypes.STRING(64),
    allowNull: true,
  });
  await queryInterface.addColumn("ResumeAnalyses", "contentFingerprint", {
    type: DataTypes.STRING(64),
    allowNull: true,
  });
  await queryInterface.addIndex("ResumeAnalyses", ["contentFingerprint", "createdAt"], {
    name: "resume_analyses_content_fingerprint_created_idx",
  });
  await queryInterface.addColumn("AnalysisRequests", "contentFingerprint", {
    type: DataTypes.STRING(64),
    allowNull: true,
  });
  await queryInterface.addIndex("AnalysisRequests", ["contentFingerprint"], {
    unique: true,
    name: "analysis_requests_active_content_fingerprint_unique",
    where: { status: "in_progress", contentFingerprint: { [Op.ne]: null } },
  });
}

export async function down(queryInterface) {
  await queryInterface.removeIndex("AnalysisRequests", "analysis_requests_active_content_fingerprint_unique");
  await queryInterface.removeColumn("AnalysisRequests", "contentFingerprint");
  await queryInterface.removeIndex("ResumeAnalyses", "resume_analyses_content_fingerprint_created_idx");
  await queryInterface.removeColumn("ResumeAnalyses", "contentFingerprint");
  await queryInterface.removeColumn("ResumeAnalyses", "contentDigest");
}
