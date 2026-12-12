import { Op } from "sequelize";

const USAGE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const REGISTRATION_EVENT_RETENTION_MS = 2 * 24 * 60 * 60 * 1000;

export async function purgeExpiredGuestData(database, now = new Date()) {
  if (!database) return { reports: 0, requests: 0, usageEvents: 0, registrationEvents: 0 };
  const [reports, requests, usageEvents, registrationEvents] = await Promise.all([
    database.models.ResumeAnalysis.destroy({
      where: { userId: null, expiresAt: { [Op.lte]: now } },
    }),
    database.models.AnalysisRequest.destroy({
      where: { expiresAt: { [Op.lte]: now } },
    }),
    database.models.UsageEvent.destroy({
      where: { createdAt: { [Op.lt]: new Date(now.getTime() - USAGE_RETENTION_MS) } },
    }),
    database.models.RegistrationEvent.destroy({
      where: { createdAt: { [Op.lt]: new Date(now.getTime() - REGISTRATION_EVENT_RETENTION_MS) } },
    }),
  ]);
  return { reports, requests, usageEvents, registrationEvents };
}
