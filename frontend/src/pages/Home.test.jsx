import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AppContext } from "../App.jsx";
import Home from "./Home.jsx";

const report = {
  id: "5edb02ac-7c19-48e1-a34f-54d40a8d40dc",
  originalFilename: "resume.pdf",
  sections: [],
  analysis: {},
  claimToken: "a-guest-claim-token-that-is-long-enough",
  quota: { remaining: 1, limit: 2 },
};

function response(body, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async text() { return JSON.stringify(body); },
  };
}

function HomeHarness({
  onReport = vi.fn(),
  initialFile = null,
  initialConsent = false,
  initialKey = "",
  retryRequested = false,
  onRetryRequested = vi.fn(),
}) {
  const [file, setFile] = useState(initialFile);
  const [consent, setConsent] = useState(initialConsent);
  const [pendingAnalysis, setPendingAnalysis] = useState(null);
  const [analysisError, setAnalysisError] = useState(null);
  const [idempotencyKey, setIdempotencyKey] = useState(initialKey);
  const [retryFlag, setRetryFlag] = useState(retryRequested);
  function setRetryRequested(value) {
    setRetryFlag(value);
    onRetryRequested(value);
  }
  const context = {
    file,
    setFile,
    heat: "Medium",
    setHeat: vi.fn(),
    jobDescription: "",
    setJobDescription: vi.fn(),
    user: null,
    consent,
    setConsent,
    setReport: onReport,
    setClaimToken: vi.fn(),
    claimNotice: "",
    pendingAnalysis,
    setPendingAnalysis,
    analysisError,
    setAnalysisError,
    idempotencyKey,
    setIdempotencyKey,
    retryRequested: retryFlag,
    setRetryRequested,
  };

  return (
    <MemoryRouter>
      <AppContext.Provider value={context}>
        <Home />
      </AppContext.Provider>
    </MemoryRouter>
  );
}

describe("Home consent and submission", () => {
  let requests;

  beforeEach(() => {
    requests = [];
    sessionStorage.clear();
    globalThis.fetch = vi.fn(async (url, options = {}) => {
      const path = new URL(url, window.location.origin).pathname;
      requests.push({ path, options });
      if (path === "/api/resumes/ai-info") {
        return response({
          providerName: "Mock Test Provider",
          configured: true,
          disclosure: "Mock provider disclosure.",
        });
      }
      if (path === "/api/resumes/quota") return response({ remaining: 2, limit: 2 });
      if (path === "/api/auth/csrf") return response({ csrfToken: "csrf-test-token" });
      if (path === "/api/resumes/analyze") return response(report, 201);
      return response({ code: "NOT_FOUND", error: "Not found" }, 404);
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("requires explicit provider-specific consent before enabling analysis", async () => {
    const user = userEvent.setup();
    render(<HomeHarness />);
    await screen.findByText("Mock Test Provider");
    expect(await screen.findByText("Roasts remaining today: 2 of 2")).toBeTruthy();
    const file = new File(["resume text"], "resume.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText("Choose a PDF or DOCX resume"), file);
    expect(screen.getByLabelText(/Redact email addresses/u).checked).toBe(true);

    const submit = screen.getByRole("button", { name: "Hand it to the editor" });
    expect(submit.disabled).toBe(true);
    expect(requests.some((request) => request.path === "/api/resumes/analyze")).toBe(false);

    await user.click(screen.getByLabelText(/I agree that my extracted resume text/u));
    expect(screen.getByText("Mock Test Provider")).toBeTruthy();
    expect(submit.disabled).toBe(false);
    expect(requests.some((request) => request.path === "/api/resumes/analyze")).toBe(false);
  });

  it("sends the file only after consent and preserves the guest claim details", async () => {
    const user = userEvent.setup();
    const onReport = vi.fn();
    render(<HomeHarness onReport={onReport} />);
    await screen.findByText("Mock Test Provider");
    const file = new File(["resume text"], "resume.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText("Choose a PDF or DOCX resume"), file);
    await user.click(screen.getByLabelText(/I agree that my extracted resume text/u));
    await user.click(screen.getByRole("button", { name: "Hand it to the editor" }));

    await waitFor(() => {
      expect(requests.some((request) => request.path === "/api/resumes/analyze")).toBe(true);
    });
    const analyzeRequest = requests.find((request) => request.path === "/api/resumes/analyze");
    expect(analyzeRequest.options.method).toBe("POST");
    expect(analyzeRequest.options.body.get("consent")).toBe("true");
    expect(analyzeRequest.options.body.get("file").name).toBe("resume.pdf");
    expect(analyzeRequest.options.headers.get("X-CSRF-Token")).toBe("csrf-test-token");
    expect(onReport).toHaveBeenCalledWith(report);
    expect(JSON.parse(localStorage.getItem("recentGuestRoasts"))[0]).toMatchObject({
      reportId: report.id,
      claimToken: report.claimToken,
    });
  });

  it("reuses the same idempotency key when the user retries a network failure", async () => {
    let analysisAttempts = 0;
    globalThis.fetch = vi.fn(async (url, options = {}) => {
      const path = new URL(url, window.location.origin).pathname;
      requests.push({ path, options });
      if (path === "/api/resumes/ai-info") {
        return response({ providerName: "Mock Test Provider", configured: true });
      }
      if (path === "/api/resumes/quota") return response({ remaining: 2, limit: 2 });
      if (path === "/api/auth/csrf") return response({ csrfToken: "csrf-test-token" });
      if (path === "/api/resumes/analyze") {
        analysisAttempts += 1;
        if (analysisAttempts === 1) throw new Error("offline");
        return response(report, 201);
      }
      return response({ code: "NOT_FOUND", error: "Not found" }, 404);
    });

    const user = userEvent.setup();
    render(<HomeHarness />);
    await screen.findByText("Mock Test Provider");
    const file = new File(["resume text"], "resume.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText("Choose a PDF or DOCX resume"), file);
    await user.click(screen.getByLabelText(/I agree that my extracted resume text/u));
    await user.click(screen.getByRole("button", { name: "Hand it to the editor" }));
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "Hand it to the editor" }));

    await waitFor(() => expect(analysisAttempts).toBe(2));
    const keys = requests
      .filter((request) => request.path === "/api/resumes/analyze")
      .map((request) => request.options.body.get("idempotencyKey"));
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it("retries the preserved upload after a rate-limit wait completes", async () => {
    const onRetryRequested = vi.fn();
    const onReport = vi.fn();
    const file = new File(["resume text"], "resume.pdf", { type: "application/pdf" });
    const retryKey = "f7349c81-45ee-4bc4-a195-07ca34a2c280";
    globalThis.fetch = vi.fn(async (url, options = {}) => {
      const path = new URL(url, window.location.origin).pathname;
      requests.push({ path, options });
      if (path === "/api/resumes/ai-info") {
        return response({ providerName: "Mock Test Provider", configured: true });
      }
      if (path === "/api/resumes/quota") return response({ remaining: 1, limit: 2 });
      if (path === "/api/auth/csrf") return response({ csrfToken: "csrf-test-token" });
      if (path === "/api/resumes/analyze") return response(report, 201);
      return response({ code: "NOT_FOUND", error: "Not found" }, 404);
    });

    render(
      <HomeHarness
        onReport={onReport}
        initialFile={file}
        initialConsent
        initialKey={retryKey}
        retryRequested
        onRetryRequested={onRetryRequested}
      />,
    );

    await waitFor(() => expect(onReport).toHaveBeenCalledWith(report));
    const analysisRequest = requests.find((entry) => entry.path === "/api/resumes/analyze");
    expect(analysisRequest.options.headers.get("Idempotency-Key")).toBe(retryKey);
    expect(analysisRequest.options.body.get("file").name).toBe("resume.pdf");
    expect(onRetryRequested).toHaveBeenCalledWith(false);
  });
});
