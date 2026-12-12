import { Router } from "express";
import { createReportContentHashes, reportOwnerFingerprint } from "../src/services/reportFingerprint.js";
import multer from "multer";
import { Op } from "sequelize";
import { z } from "zod";
import { analyzeResume } from "../src/ai/analysisService.js";
import { getAiProviderDetails, getConfiguredProvider } from "../src/ai/providers.js";
import {
  deriveClaimToken,
  hashClientIp,
  getGuestIdentity,
  hashGuestIdentity,
  hashToken,
  verifyCsrf,
} from "../src/auth/security.js";
import { AppError } from "../src/services/errors.js";
import {
  getQuotaSnapshot,
  reserveAiUsage,
} from "../src/services/quotas.js";
import { processResumeFile, resumeLimits, safeOriginalFilename } from "../src/services/resumeProcessing.js";
import { createPdfReport } from "../src/services/pdfReport.js";
import { createAuthMiddleware, createOptionalAuthMiddleware } from "./auth.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 8 },
});
const idSchema = z.string().uuid();
const heatSchema = z.enum(["Mild", "Medium", "Savage"]).default("Medium");
const IDEMPOTENCY_LIFETIME_MS = 24 * 60 * 60 * 1000;
const ANALYZE_BURST_LIMIT = 10;
const ANALYZE_BURST_WINDOW_MS = 60 * 1000;
const READ_LIMIT = 300;
const READ_WINDOW_MS = 60 * 1000;

function ensureDatabase(database) {
  if (!database) {
    throw new AppError(503, "DATABASE_UNAVAILABLE", "Resume reports and quotas are unavailable until the database is configured.");
  }
}

function readGuestHash(request, response) {
  return hashGuestIdentity(getGuestIdentity(request, response));
}

function reportWhere(request, reportId, guestHash) {
  const where = { id: reportId };
  if (request.user) {
    where.userId = request.user.id;
  } else {
    where.userId = null;
    where.guestHash = guestHash;
    where.expiresAt = { [Op.gt]: new Date() };
  }
  return where;
}

function requireCsrf(request) {
  if (!verifyCsrf(request)) {
    throw new AppError(403, "CSRF_FAILED", "Refresh the page and try again.");
  }
}

function extractionNotice(report) {
  const truncated = Boolean(report.extractionTruncated);
  const characterLimit = report.extractionCharacterLimit || null;
  return {
    truncated,
    characterLimit,
    notices: truncated
      ? [characterLimit
        ? `Only the first ${characterLimit.toLocaleString("en-US")} characters were used.`
        : "Only the beginning of the extracted resume text was analyzed."]
      : [],
  };
}

function publicExtraction(extraction) {
  return {
    fileType: extraction.fileType,
    sections: extraction.sections,
    extractedCharacterCount: extraction.extractedCharacterCount,
    meaningfulCharacterCount: extraction.meaningfulCharacterCount,
    characterLimit: extraction.characterLimit || resumeLimits.maxTextCharacters,
    truncated: extraction.truncated,
    notices: extraction.notices,
  };
}

function safeReportSummary(report) {
  return {
    id: report.id,
    originalFilename: report.originalFilename,
    createdAt: report.createdAt,
    overallScore: report.overallScore,
    scoreLabel: report.scoreLabel,
    heatDefault: report.heatDefault,
    overallSummary: report.overallSummary,
    jobDescriptionProvided: report.jobDescriptionProvided,
    extraction: extractionNotice(report),
  };
}

function publicReport(report) {
  return {
    id: report.id,
    originalFilename: report.originalFilename,
    createdAt: report.createdAt,
    heatDefault: report.heatDefault,
    sections: report.sections,
    analysis: report.structuredResults,
    jobDescriptionProvided: report.jobDescriptionProvided,
    expiresAt: report.expiresAt,
    extraction: extractionNotice(report),
  };
}

async function findExistingIdempotentReport(database, idempotencyKeyHash, owner) {
  const request = await database.models.AnalysisRequest.findByPk(idempotencyKeyHash);
  if (!request) return null;
  if (request.expiresAt && request.expiresAt <= new Date()) {
    await request.destroy();
    return null;
  }
  if (request.userId !== (owner.userId || null) || request.guestHash !== (owner.guestHash || null)) {
    throw new AppError(409, "IDEMPOTENCY_KEY_REUSED", "This submission key was already used. Start a new analysis.");
  }
  if (request.status === "complete" && !request.analysisId) {
    await request.destroy();
    return null;
  }
  if (request.status !== "complete") {
    const startedAt = request.createdAt ? new Date(request.createdAt).getTime() : Date.now();
    if (Date.now() - startedAt > 15 * 60 * 1000) {
      await request.destroy();
      return null;
    }
    throw new AppError(409, "ANALYSIS_IN_PROGRESS", "This analysis is already running. Wait for it to finish.");
  }
  const report = await database.models.ResumeAnalysis.findByPk(request.analysisId);
  if (!report) await request.destroy();
  return report;
}

export function createResumeRouter(database, { providerFactory = getConfiguredProvider } = {}) {
  const router = Router();
  const analyzeBurstWindows = new Map();
  const readWindows = new Map();
  const optionalAuth = createOptionalAuthMiddleware(database);
  const authenticate = createAuthMiddleware(database);
  const enforceAnalyzeBurstLimit = (request, _response, next) => {
    const now = Date.now();
    const ip = request.ip || request.socket.remoteAddress || "unknown";
    const current = analyzeBurstWindows.get(ip);
    if (current && current.resetAt > now && current.count >= ANALYZE_BURST_LIMIT) {
      next(new AppError(429, "ANALYZE_RATE_LIMIT", "Too many analysis requests from this network. Please wait a minute and try again."));
      return;
    }

    if (!current || current.resetAt <= now) {
      analyzeBurstWindows.set(ip, { count: 1, resetAt: now + ANALYZE_BURST_WINDOW_MS });
    } else {
      analyzeBurstWindows.set(ip, { ...current, count: current.count + 1 });
    }
    if (analyzeBurstWindows.size > 2_000) {
      for (const [key, window] of analyzeBurstWindows) {
        if (window.resetAt <= now) analyzeBurstWindows.delete(key);
      }
    }
    next();
  };
  const enforceReadLimit = (request, _response, next) => {
    const now = Date.now();
    const ip = request.ip || request.socket.remoteAddress || "unknown";
    const current = readWindows.get(ip);
    if (current && current.resetAt > now && current.count >= READ_LIMIT) {
      next(new AppError(429, "REPORT_READ_RATE_LIMIT", "Too many report requests. Please wait a moment and try again."));
      return;
    }
    if (!current || current.resetAt <= now) {
      readWindows.set(ip, { count: 1, resetAt: now + READ_WINDOW_MS });
    } else {
      readWindows.set(ip, { ...current, count: current.count + 1 });
    }
    if (readWindows.size > 2_000) {
      for (const [key, window] of readWindows) {
        if (window.resetAt <= now) readWindows.delete(key);
      }
    }
    next();
  };

  router.get("/ai-info", (_request, response, next) => {
    try {
      response.json(getAiProviderDetails());
    } catch (error) {
      next(error);
    }
  });

  router.get("/quota", enforceReadLimit, optionalAuth, async (request, response, next) => {
    try {
      ensureDatabase(database);
      const guestHash = request.user ? null : readGuestHash(request, response);
      const ipHash = hashClientIp(request.ip || request.socket.remoteAddress || "unknown");
      const quota = await getQuotaSnapshot({
        database,
        userId: request.user?.id,
        ipHash,
        guestHash,
      });
      response.json(quota);
    } catch (error) {
      next(error);
    }
  });

  router.get("/history", enforceReadLimit, authenticate, async (request, response, next) => {
    try {
      ensureDatabase(database);
      const page = Number(request.query.page || 1);
      const pageSize = Number(request.query.pageSize || 10);
      if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) {
        throw new AppError(400, "INVALID_PAGINATION", "Choose a page size between 1 and 50.");
      }
      const { count, rows } = await database.models.ResumeAnalysis.findAndCountAll({
        where: { userId: request.user.id },
        order: [["createdAt", "DESC"]],
        limit: pageSize,
        offset: (page - 1) * pageSize,
      });
      response.json({ reports: rows.map(safeReportSummary), page, pageSize, total: count });
    } catch (error) {
      next(error);
    }
  });

  router.post("/extract", upload.single("file"), async (request, response, next) => {
    try {
      if (!request.file) {
        throw new AppError(400, "FILE_REQUIRED", "Choose a PDF or DOCX resume to continue.");
      }
      const extraction = await processResumeFile(request.file);
      response.json({
        originalFilename: safeOriginalFilename(request.file.originalname),
        extraction: publicExtraction(extraction),
        notice: "Extraction only. This endpoint does not analyze, save, or send resume text to an AI provider.",
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/analyze", enforceAnalyzeBurstLimit, optionalAuth, upload.single("file"), async (request, response, next) => {
    let reservation;
    let usageEvent;
    let analysisCommitted = false;
    const analysisController = new AbortController();
    response.once("close", () => {
      if (!response.writableEnded) analysisController.abort();
    });
    try {
      if (!request.file) {
        throw new AppError(400, "FILE_REQUIRED", "Choose a PDF or DOCX resume to continue.");
      }
      if (request.body?.consent !== "true") {
        throw new AppError(400, "AI_CONSENT_REQUIRED", "Confirm that your resume text may be sent to the configured AI provider.");
      }
      ensureDatabase(database);
      requireCsrf(request);
      const submittedKey = request.get("idempotency-key") || request.body?.idempotencyKey || "";
      const keyParse = idSchema.safeParse(submittedKey);
      if (!keyParse.success) throw new AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "Refresh the analysis form and try again.");
      const heat = heatSchema.safeParse(request.body?.heat || "Medium");
      if (!heat.success) throw new AppError(400, "INVALID_HEAT", "Choose mild, medium, or savage feedback.");

      const guestIdentity = request.user ? null : getGuestIdentity(request, response);
      const guestHash = guestIdentity ? hashGuestIdentity(guestIdentity) : null;
      const owner = { userId: request.user?.id || null, guestHash };
      const idempotencyKeyHash = hashToken(`${owner.userId || guestHash}:${submittedKey}`);
      const existing = await findExistingIdempotentReport(database, idempotencyKeyHash, owner);
      if (existing) {
        const quota = await getQuotaSnapshot({
          database,
          userId: owner.userId,
          ipHash: hashClientIp(request.ip || request.socket.remoteAddress || "unknown"),
          guestHash,
        });
        const claimToken = guestIdentity ? deriveClaimToken(submittedKey, guestIdentity) : null;
        response.json({ ...publicReport(existing), claimToken, quota, idempotentReplay: true });
        return;
      }

      const extraction = await processResumeFile(request.file);
      const jobDescription = request.body?.jobDescription || "";
      const contentHashes = createReportContentHashes({
        sections: extraction.sections,
        jobDescription,
      }, owner);
      if (request.body?.roastAgain !== "true") {
        const duplicate = await database.models.ResumeAnalysis.findOne({
          where: { contentFingerprint: contentHashes.contentFingerprint },
        });
        if (duplicate) {
          const quota = await getQuotaSnapshot({
            database,
            userId: owner.userId,
            ipHash: hashClientIp(request.ip || request.socket.remoteAddress || "unknown"),
            guestHash,
          });
          response.json({
            ...publicReport(duplicate),
            duplicate: true,
            roastAgainAvailable: quota.remaining > 0 && quota.globalRemaining > 0,
            quota,
          });
          return;
        }
      }
      const provider = providerFactory();
      const ip = request.ip || request.socket.remoteAddress || "unknown";
      reservation = await database.models.AnalysisRequest.create({
        idempotencyKeyHash,
        userId: owner.userId,
        guestHash,
        contentFingerprint: contentHashes.contentFingerprint,
        status: "in_progress",
        expiresAt: new Date(Date.now() + IDEMPOTENCY_LIFETIME_MS),
      });
      const usageReservation = await reserveAiUsage({
        database,
        userId: owner.userId,
        ip,
        guestIdentity,
      });
      usageEvent = usageReservation.usageEvent;

      const analysis = await analyzeResume({
        sections: extraction.sections,
        fullSourceSections: extraction.fullSourceSections,
        jobDescription,
        profileContext: request.user ? {
          roleType: request.user.roleType,
          industry: request.user.industry,
          experienceLevel: request.user.experienceLevel,
          targetRole: request.user.targetRole,
          country: request.user.country,
        } : null,
        truncated: extraction.truncated,
        redactPersonalInfo: request.body?.redactPersonalInfo !== "false",
        provider,
        signal: analysisController.signal,
      });
      const claimToken = guestIdentity ? deriveClaimToken(submittedKey, guestIdentity) : null;
      const reportExpiresAt = guestIdentity ? new Date(Date.now() + IDEMPOTENCY_LIFETIME_MS) : null;
      const report = await database.sequelize.transaction(async (transaction) => {
        const saved = await database.models.ResumeAnalysis.create({
          userId: owner.userId,
          originalFilename: safeOriginalFilename(request.file.originalname),
          overallScore: analysis.overallScore,
          scoreLabel: analysis.scoreLabel,
          heatDefault: heat.data,
          overallSummary: analysis.overallSummary,
          structuredResults: analysis,
          sections: extraction.sections,
          extractionTruncated: extraction.truncated,
          extractionCharacterLimit: extraction.characterLimit,
          jobDescriptionProvided: Boolean(request.body?.jobDescription?.trim()),
          aiProvider: analysis.provider,
          aiModel: analysis.model,
          claimTokenHash: claimToken ? hashToken(claimToken) : null,
          guestHash,
          idempotencyKeyHash,
          contentDigest: contentHashes.contentDigest,
          contentFingerprint: contentHashes.contentFingerprint,
          expiresAt: reportExpiresAt,
        }, { transaction });
        await usageEvent.update({ status: "completed" }, { transaction });
        await reservation.update({ status: "complete", analysisId: saved.id }, { transaction });
        return saved;
      });
      analysisCommitted = true;
      console.info("Resume mark placement summary", {
        reportId: report.id,
        ...(analysis.markPlacement || { total: 0, placed: 0, noteOnly: 0, reasons: {} }),
      });
      response.status(201).json({
        ...publicReport(report),
        extraction: publicExtraction(extraction),
        claimToken,
        quota: usageReservation.quota,
        notice: "The original file was not stored. Guest reports expire after 24 hours; account reports remain until deleted.",
      });
    } catch (error) {
      if (error?.name === "SequelizeUniqueConstraintError" && !reservation) {
        next(new AppError(409, "ANALYSIS_IN_PROGRESS", "This analysis is already running. Wait for it to finish."));
        return;
      }
      if (reservation && reservation.status !== "complete") {
        await reservation.destroy().catch((cleanupError) => {
          console.error("Could not clear failed analysis reservation", { name: cleanupError?.name || "Error" });
        });
      }
      if (usageEvent && !analysisCommitted) {
        await usageEvent.update({ status: "failed" }).catch((cleanupError) => {
          console.error("Could not release failed analysis quota reservation", { name: cleanupError?.name || "Error" });
        });
      }
      next(error);
    }
  });

  router.post("/:id/claim", authenticate, async (request, response, next) => {
    try {
      requireCsrf(request);
      const reportId = idSchema.safeParse(request.params.id);
      if (!reportId.success) throw new AppError(404, "REPORT_NOT_FOUND", "This report could not be found.");
      const input = z.object({ claimToken: z.string().min(20).max(256) }).safeParse(request.body);
      if (!input.success) throw new AppError(400, "CLAIM_TOKEN_REQUIRED", "This guest report could not be claimed.");
      const guestHash = hashGuestIdentity(getGuestIdentity(request, response));
      const [claimed] = await database.models.ResumeAnalysis.update({
        userId: request.user.id,
        claimTokenHash: null,
        guestHash: null,
        expiresAt: null,
      }, {
        where: {
          id: reportId.data,
          userId: null,
          guestHash,
          claimTokenHash: hashToken(input.data.claimToken),
          expiresAt: { [Op.gt]: new Date() },
        },
      });
      if (claimed !== 1) throw new AppError(404, "REPORT_NOT_FOUND", "This report could not be found or has expired.");
      const report = await database.models.ResumeAnalysis.findByPk(reportId.data);
      const contentFingerprint = report?.contentDigest
        ? reportOwnerFingerprint(report.contentDigest, { userId: request.user.id })
        : report?.contentFingerprint;
      if (contentFingerprint) await report.update({ contentFingerprint });
      await database.models.AnalysisRequest.update({
        userId: request.user.id,
        guestHash: null,
        ...(contentFingerprint ? { contentFingerprint } : {}),
      }, { where: { analysisId: reportId.data } });
      response.json({ claimed: true, id: reportId.data });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id/report", enforceReadLimit, optionalAuth, async (request, response, next) => {
    try {
      ensureDatabase(database);
      const reportId = idSchema.safeParse(request.params.id);
      if (!reportId.success) throw new AppError(404, "REPORT_NOT_FOUND", "This report could not be found.");
      const guestHash = request.user ? null : readGuestHash(request, response);
      const report = await database.models.ResumeAnalysis.findOne({
        where: reportWhere(request, reportId.data, guestHash),
      });
      if (!report) throw new AppError(404, "REPORT_NOT_FOUND", "This report could not be found.");
      const requestedHeat = String(request.query.heat || "medium").toLowerCase();
      const heat = { mild: "Mild", medium: "Medium", savage: "Savage" }[requestedHeat];
      if (!heat) throw new AppError(400, "INVALID_HEAT", "Choose mild, medium, or savage feedback.");
      let pdf;
      try {
        pdf = await createPdfReport({ report, heat });
      } catch {
        throw new AppError(500, "PDF_GENERATION_FAILED", "The PDF report could not be generated. Please retry.");
      }
      const filename = safeOriginalFilename(report.originalFilename).replace(/["\\]/gu, "_");
      response.setHeader("Content-Type", "application/pdf");
      response.setHeader("Content-Disposition", `attachment; filename="${filename}.pdf"`);
      response.setHeader("Content-Length", pdf.length);
      response.send(pdf);
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id", enforceReadLimit, optionalAuth, async (request, response, next) => {
    try {
      ensureDatabase(database);
      const reportId = idSchema.safeParse(request.params.id);
      if (!reportId.success) throw new AppError(404, "REPORT_NOT_FOUND", "This report could not be found.");
      const guestHash = request.user ? null : readGuestHash(request, response);
      const report = await database.models.ResumeAnalysis.findOne({
        where: reportWhere(request, reportId.data, guestHash),
      });
      if (!report) throw new AppError(404, "REPORT_NOT_FOUND", "This report could not be found.");
      response.json(publicReport(report));
    } catch (error) {
      next(error);
    }
  });

  router.delete("/:id", optionalAuth, async (request, response, next) => {
    try {
      requireCsrf(request);
      ensureDatabase(database);
      const reportId = idSchema.safeParse(request.params.id);
      if (!reportId.success) throw new AppError(404, "REPORT_NOT_FOUND", "This report could not be found.");
      const guestHash = request.user ? null : readGuestHash(request, response);
      const report = await database.models.ResumeAnalysis.findOne({
        where: reportWhere(request, reportId.data, guestHash),
      });
      if (!report) throw new AppError(404, "REPORT_NOT_FOUND", "This report could not be found.");
      await database.models.AnalysisRequest.destroy({ where: { analysisId: report.id } });
      await report.destroy();
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  return router;
}
