let csrfToken;
let csrfTokenRequest;

export class ApiError extends Error {
  constructor(message, status, code, options = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.referenceId = options.referenceId;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

function retryAfterFromHeader(headers) {
  const value = headers?.get("Retry-After");
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds));
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? Math.max(0, Math.ceil((timestamp - Date.now()) / 1000)) : undefined;
}

async function readResponse(response) {
  if (response.status === 204) return null;
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { error: text };
  }
}

function getCsrfToken() {
  if (csrfToken) return Promise.resolve(csrfToken);
  if (!csrfTokenRequest) {
    csrfTokenRequest = (async () => {
      const response = await fetch("/api/auth/csrf", { credentials: "same-origin" });
      const body = await readResponse(response);
      if (!response.ok || !body?.csrfToken) {
        throw new ApiError(body?.error || "Could not start a secure request. Reload and try again.", response.status, body?.code, {
          referenceId: body?.referenceId,
          retryAfterSeconds: body?.retryAfterSeconds ?? retryAfterFromHeader(response.headers),
        });
      }
      csrfToken = body.csrfToken;
      return csrfToken;
    })().finally(() => {
      csrfTokenRequest = null;
    });
  }
  return csrfTokenRequest;
}

export function clearCsrfToken() {
  csrfToken = undefined;
  csrfTokenRequest = null;
}

export async function apiRequest(path, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const { responseType, ...fetchOptions } = options;
  const headers = new Headers(options.headers || {});
  const init = { ...fetchOptions, method, headers, credentials: "same-origin" };
  if (options.body && !(options.body instanceof FormData) && typeof options.body !== "string") {
    headers.set("Content-Type", "application/json");
    init.body = JSON.stringify(options.body);
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    headers.set("X-CSRF-Token", csrfToken || await getCsrfToken());
  }

  const send = () => fetch(path, init);
  let response;
  try {
    response = await send();
  } catch {
    throw new ApiError("Network connection failed. Check your connection and retry.", 0, "NETWORK_ERROR");
  }
  const isAuthEntry = ["/api/auth/login", "/api/auth/register", "/api/auth/refresh"].includes(path);
  if (response.status === 401 && !isAuthEntry) {
    try {
      const refreshResponse = await fetch("/api/auth/refresh", {
        method: "POST",
        credentials: "same-origin",
        signal: options.signal,
        headers: { "X-CSRF-Token": csrfToken || await getCsrfToken() },
      });
      if (refreshResponse.ok) response = await send();
    } catch {
      throw new ApiError("Network connection failed. Check your connection and retry.", 0, "NETWORK_ERROR");
    }
  }
  if (responseType === "blob" && response.ok) return response.blob();
  const body = await readResponse(response);
  if (!response.ok) {
    throw new ApiError(body?.error || "The request could not be completed.", response.status, body?.code, {
      referenceId: body?.referenceId,
      retryAfterSeconds: body?.retryAfterSeconds ?? retryAfterFromHeader(response.headers),
    });
  }
  return body;
}

export async function downloadReportPdf(reportId, heat, filename) {
  const blob = await apiRequest(
    `/api/resumes/${encodeURIComponent(reportId)}/report?heat=${encodeURIComponent(heat.toLowerCase())}`,
    { responseType: "blob" },
  );
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${filename.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "_") || "resume-report"}.pdf`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function getCurrentUser() {
  const result = await apiRequest("/api/auth/me");
  return result.user;
}