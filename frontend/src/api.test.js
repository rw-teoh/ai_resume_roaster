import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("API CSRF handling", () => {
  it("shares one CSRF bootstrap across concurrent state-changing requests", async () => {
    let csrfRequests = 0;
    let csrfCookie;
    const waits = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
    const fetchMock = vi.fn(async (url, options = {}) => {
      if (url === "/api/auth/csrf") {
        const requestNumber = ++csrfRequests;
        const token = `csrf-${requestNumber}`;
        await waits(requestNumber * 5);
        csrfCookie = token;
        return {
          ok: true,
          status: 200,
          text: async () => {
            await waits((4 - requestNumber) * 10);
            return JSON.stringify({ csrfToken: token });
          },
        };
      }

      const submittedToken = options.headers.get("X-CSRF-Token");
      return submittedToken === csrfCookie
        ? { ok: true, status: 201, text: async () => JSON.stringify({ user: { id: "created" } }) }
        : { ok: false, status: 403, text: async () => JSON.stringify({ code: "CSRF_FAILED" }) };
    });

    vi.stubGlobal("fetch", fetchMock);
    const { apiRequest } = await import("./api.js");

    const responses = await Promise.all([
      apiRequest("/api/auth/register", { method: "POST", body: { email: "one@example.test" } }),
      apiRequest("/api/auth/register", { method: "POST", body: { email: "two@example.test" } }),
      apiRequest("/api/auth/register", { method: "POST", body: { email: "three@example.test" } }),
    ]);

    expect(csrfRequests).toBe(1);
    expect(responses).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});

describe("API error details", () => {
  it("preserves backend error code, reference id, and retry delay", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: false,
      status: 429,
      headers: new Headers({ "retry-after": "8" }),
      text: async () => JSON.stringify({
        code: "AI_RATE_LIMIT",
        error: "Rate limit: retry shortly.",
        referenceId: "a1b2c3d4",
      }),
    })));
    const { apiRequest } = await import("./api.js");

    await expect(apiRequest("/api/resumes/analyze")).rejects.toMatchObject({
      code: "AI_RATE_LIMIT",
      status: 429,
      referenceId: "a1b2c3d4",
      retryAfterSeconds: 8,
      message: "Rate limit: retry shortly.",
    });
  });
});
