import { resolve4, resolveMx } from "node:dns/promises";
import { domainToASCII } from "node:url";
import { AppError } from "../services/errors.js";

const DOMAIN_SUGGESTIONS = new Map([
  ["gamil.com", "gmail.com"],
  ["gmal.com", "gmail.com"],
  ["gmai.com", "gmail.com"],
  ["gmial.com", "gmail.com"],
  ["hotmial.com", "hotmail.com"],
  ["hotmail.con", "hotmail.com"],
  ["outlok.com", "outlook.com"],
  ["yaho.com", "yahoo.com"],
]);

const DEFINITE_MISSING_CODES = new Set(["ENODATA", "ENOTFOUND"]);
const DEFAULT_DNS_TIMEOUT_MS = 1_500;

export function normalizeEmail(email) {
  const normalized = email.trim().toLowerCase();
  const separator = normalized.lastIndexOf("@");
  if (separator < 1) return normalized;
  const domain = domainToASCII(normalized.slice(separator + 1));
  return domain ? `${normalized.slice(0, separator)}@${domain.toLowerCase()}` : normalized;
}

export function suggestEmailCorrection(email) {
  const normalized = normalizeEmail(email);
  const separator = normalized.lastIndexOf("@");
  if (separator < 1) return null;
  const localPart = normalized.slice(0, separator);
  const domain = normalized.slice(separator + 1);
  const suggestedDomain = DOMAIN_SUGGESTIONS.get(domain);
  return suggestedDomain ? `${localPart}@${suggestedDomain}` : null;
}

function isNoMailMx(records) {
  return records.length > 0 && records.every((record) => record.exchange === ".");
}

function withTimeout(operation, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error("DNS lookup timed out.");
      error.code = "DNS_TIMEOUT";
      reject(error);
    }, timeoutMs);
  });
  return Promise.race([Promise.resolve().then(operation), timeout])
    .finally(() => clearTimeout(timer));
}

function warnDnsUnavailable(logger, error) {
  const message = "Email domain DNS lookup was unavailable; allowing registration.";
  const details = { code: error?.code || "DNS_LOOKUP_FAILED" };
  if (typeof logger === "function") logger(message, details);
  else logger?.warn?.(message, details);
}

function invalidDomain() {
  return new AppError(
    400,
    "EMAIL_DOMAIN_INVALID",
    "This email domain does not exist or is not configured to receive email.",
  );
}

export async function validateEmailDomain(email, {
  resolveMx: lookupMx = resolveMx,
  resolve4: lookupA = resolve4,
  timeoutMs = DEFAULT_DNS_TIMEOUT_MS,
  logger = console,
} = {}) {
  const suggestion = suggestEmailCorrection(email);
  const normalized = normalizeEmail(email);
  const domain = normalized.slice(normalized.lastIndexOf("@") + 1);

  try {
    const records = await withTimeout(() => lookupMx(domain), timeoutMs);
    if (records.some((record) => record.exchange !== ".")) return suggestion;
    if (isNoMailMx(records)) {
      if (suggestion) return suggestion;
      throw invalidDomain();
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (error?.code === "ENOTFOUND") {
      if (suggestion) return suggestion;
      throw invalidDomain();
    }
    if (error?.code !== "ENODATA") {
      warnDnsUnavailable(logger, error);
      return suggestion;
    }
  }

  try {
    const addresses = await withTimeout(() => lookupA(domain), timeoutMs);
    if (addresses.length > 0) return suggestion;
    if (suggestion) return suggestion;
    throw invalidDomain();
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (DEFINITE_MISSING_CODES.has(error?.code)) {
      if (suggestion) return suggestion;
      throw invalidDomain();
    }
    warnDnsUnavailable(logger, error);
    return suggestion;
  }
}
