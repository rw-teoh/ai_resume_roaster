import { DataTypes } from "sequelize";

export function defineModels(sequelize) {
  const User = sequelize.define(
    "User",
    {
      id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
      email: { type: DataTypes.STRING(320), allowNull: false, unique: true },
      passwordHash: { type: DataTypes.STRING(255), allowNull: false },
      fullName: { type: DataTypes.STRING(120), allowNull: true },
      roleType: { type: DataTypes.STRING(32), allowNull: true },
      industry: { type: DataTypes.STRING(120), allowNull: true },
      experienceLevel: { type: DataTypes.STRING(32), allowNull: true },
      targetRole: { type: DataTypes.STRING(120), allowNull: true },
      country: { type: DataTypes.STRING(80), allowNull: true },
      passwordResetTokenHash: { type: DataTypes.STRING(64), allowNull: true },
      passwordResetTokenExpiresAt: { type: DataTypes.DATE, allowNull: true },
      deletedAt: { type: DataTypes.DATE, allowNull: true },
    },
    { tableName: "Users", paranoid: true },
  );

  const Session = sequelize.define(
    "Session",
    {
      id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
      userId: { type: DataTypes.UUID, allowNull: false },
      tokenHash: { type: DataTypes.STRING(128), allowNull: false, unique: true },
      expiresAt: { type: DataTypes.DATE, allowNull: false },
      revokedAt: { type: DataTypes.DATE, allowNull: true },
      userAgent: { type: DataTypes.STRING(512), allowNull: true },
      createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    },
    { tableName: "Sessions", timestamps: false },
  );

  const RegistrationEvent = sequelize.define(
    "RegistrationEvent",
    {
      id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
      ipHash: { type: DataTypes.STRING(128), allowNull: false },
      createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    },
    { tableName: "RegistrationEvents", timestamps: false },
  );

  const ResumeAnalysis = sequelize.define(
    "ResumeAnalysis",
    {
      id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
      userId: { type: DataTypes.UUID, allowNull: true },
      originalFilename: { type: DataTypes.STRING(255), allowNull: false },
      overallScore: { type: DataTypes.INTEGER, allowNull: false, validate: { min: 0, max: 100 } },
      scoreLabel: { type: DataTypes.STRING(32), allowNull: false },
      heatDefault: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "Medium" },
      overallSummary: { type: DataTypes.STRING(300), allowNull: false },
      structuredResults: { type: DataTypes.JSONB, allowNull: false },
      sections: { type: DataTypes.JSONB, allowNull: false },
      extractionTruncated: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      extractionCharacterLimit: { type: DataTypes.INTEGER, allowNull: true },
      jobDescriptionProvided: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      aiProvider: { type: DataTypes.STRING(32), allowNull: false },
      aiModel: { type: DataTypes.STRING(128), allowNull: false },
      claimTokenHash: { type: DataTypes.STRING(128), allowNull: true },
      guestHash: { type: DataTypes.STRING(64), allowNull: true },
      idempotencyKeyHash: { type: DataTypes.STRING(64), allowNull: true },
      contentDigest: { type: DataTypes.STRING(64), allowNull: true },
      contentFingerprint: { type: DataTypes.STRING(64), allowNull: true },
      expiresAt: { type: DataTypes.DATE, allowNull: true },
    },
    { tableName: "ResumeAnalyses" },
  );

  const UsageEvent = sequelize.define(
    "UsageEvent",
    {
      id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
      userId: { type: DataTypes.UUID, allowNull: true },
      ipHash: { type: DataTypes.STRING(128), allowNull: false },
      guestHash: { type: DataTypes.STRING(64), allowNull: true },
      status: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "completed" },
      createdAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    },
    { tableName: "UsageEvents", timestamps: false },
  );

  const AnalysisRequest = sequelize.define(
    "AnalysisRequest",
    {
      idempotencyKeyHash: { type: DataTypes.STRING(64), primaryKey: true },
      userId: { type: DataTypes.UUID, allowNull: true },
      guestHash: { type: DataTypes.STRING(64), allowNull: true },
      contentFingerprint: { type: DataTypes.STRING(64), allowNull: true },
      analysisId: { type: DataTypes.UUID, allowNull: true },
      status: { type: DataTypes.STRING(16), allowNull: false },
      expiresAt: { type: DataTypes.DATE, allowNull: true },
    },
    { tableName: "AnalysisRequests" },
  );

  User.hasMany(Session, { foreignKey: "userId", onDelete: "CASCADE" });
  Session.belongsTo(User, { foreignKey: "userId" });
  User.hasMany(ResumeAnalysis, { foreignKey: "userId", onDelete: "CASCADE" });
  ResumeAnalysis.belongsTo(User, { foreignKey: "userId" });
  User.hasMany(UsageEvent, { foreignKey: "userId", onDelete: "CASCADE" });
  UsageEvent.belongsTo(User, { foreignKey: "userId" });

  return { User, Session, RegistrationEvent, ResumeAnalysis, UsageEvent, AnalysisRequest };
}
