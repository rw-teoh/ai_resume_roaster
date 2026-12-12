const STORAGE_KEY = "recentGuestRoasts";
const GUEST_REPORT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_GUEST_REPORTS = 20;

function readEntries(storage) {
  try {
    const parsed = JSON.parse(storage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((item) => (
      typeof item?.reportId === "string"
      && typeof item?.claimToken === "string"
      && Number.isFinite(Date.parse(item.expiresAt))
    )) : [];
  } catch {
    return [];
  }
}

export function getRecentGuestRoasts(storage = window.localStorage, now = Date.now()) {
  const entries = readEntries(storage).filter((item) => Date.parse(item.expiresAt) > now);
  storage.setItem(STORAGE_KEY, JSON.stringify(entries));
  return entries;
}

export function rememberGuestRoast(report, storage = window.localStorage, now = Date.now()) {
  const reportId = report?.id || report?.reportId;
  if (!reportId || !report.claimToken) return getRecentGuestRoasts(storage, now);
  const expiresAt = report.expiresAt || new Date(now + GUEST_REPORT_TTL_MS).toISOString();
  const entry = {
    reportId,
    claimToken: report.claimToken,
    originalFilename: report.originalFilename || "Resume",
    createdAt: report.createdAt || new Date(now).toISOString(),
    expiresAt,
  };
  const entries = [
    entry,
    ...getRecentGuestRoasts(storage, now).filter((item) => item.reportId !== reportId),
  ].slice(0, MAX_GUEST_REPORTS);
  storage.setItem(STORAGE_KEY, JSON.stringify(entries));
  return entries;
}

export function forgetGuestRoast(reportId, storage = window.localStorage) {
  const entries = readEntries(storage).filter((item) => item.reportId !== reportId);
  storage.setItem(STORAGE_KEY, JSON.stringify(entries));
  return entries;
}

export function clearGuestRoasts(storage = window.localStorage) {
  storage.removeItem(STORAGE_KEY);
}
