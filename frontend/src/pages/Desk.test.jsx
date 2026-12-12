import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AppContext } from "../App.jsx";
import Desk from "./Desk.jsx";

const originalMatchMedia = window.matchMedia;
const originalFetch = globalThis.fetch;

function DeskHarness({
  report = null,
  pendingAnalysis = null,
  analysisError = null,
  onAnalysisError = vi.fn(),
  onRetryRequested = vi.fn(),
}) {
  const [heat, setHeat] = useState("Medium");
  const context = {
    heat,
    setHeat,
    jobDescription: "",
    report,
    setReport: vi.fn(),
    setFile: vi.fn(),
    setClaimToken: vi.fn(),
    pendingAnalysis,
    setPendingAnalysis: vi.fn(),
    analysisError,
    setAnalysisError: onAnalysisError,
    setRetryRequested: onRetryRequested,
  };
  return (
    <AppContext.Provider value={context}>
      <Desk />
    </AppContext.Provider>
  );
}

function renderDesk(prefersReducedMotion = false, options = {}) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockReturnValue({ matches: prefersReducedMotion }),
  });
  return render(
    <MemoryRouter initialEntries={["/desk"]}>
      <Routes>
        <Route path="/" element={<p>Upload home</p>} />
        <Route path="/desk" element={<DeskHarness {...options} />} />
      </Routes>
    </MemoryRouter>,
  );
}

function createReport(overrides = {}) {
  return {
    id: "5edb02ac-7c19-48e1-a34f-54d40a8d40dc",
    sections: [{ id: "summary", heading: "SUMMARY", text: "Clear evidence is still missing." }],
    analysis: {
      overallScore: 70,
      scoreLabel: "GETTING THERE",
      overallSummary: "The summary is part of the stored report, not this reference layout.",
      roast: { mild: "A gentle nudge.", medium: "Show the evidence.", savage: "The evidence has gone missing." },
      marks: [],
      sectionNotes: [],
      keyWeaknesses: [],
      recommendations: [],
      sentenceRewrites: [],
      categories: [],
      jobMatch: null,
    },
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  if (originalMatchMedia) {
    Object.defineProperty(window, "matchMedia", { configurable: true, value: originalMatchMedia });
  } else {
    delete window.matchMedia;
  }
  globalThis.fetch = originalFetch;
});

describe("Desk accessibility and motion preference", () => {
  it("supports arrow and Home/End navigation across report tabs", () => {
    vi.useFakeTimers();
    renderDesk(false, { report: createReport() });
    fireEvent.click(screen.getByRole("button", { name: "Skip to results" }));

    const fixesTab = screen.getByRole("tab", { name: "Fixes" });
    const rewritesTab = screen.getByRole("tab", { name: "Rewrites" });
    const scoresTab = screen.getByRole("tab", { name: "Scores" });
    fireEvent.keyDown(fixesTab, { key: "ArrowRight" });
    expect(document.activeElement).toBe(rewritesTab);
    expect(rewritesTab.getAttribute("aria-selected")).toBe("true");
    expect(document.getElementById("panel-fixes").hidden).toBe(true);
    expect(document.getElementById("panel-rewrites").hidden).toBe(false);

    fireEvent.keyDown(rewritesTab, { key: "End" });
    expect(document.activeElement).toBe(scoresTab);
  });

  it("skips the animation sequence when reduced motion is requested", () => {
    renderDesk(true, { report: createReport() });
    expect(screen.getByRole("tablist", { name: "Report sections" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download PDF report" })).toBeTruthy();
    expect(document.querySelector(".resume-paper").className).toContain("is-static");
    expect(screen.queryByRole("button", { name: "Cancel preview" })).toBeNull();
    expect(screen.queryByText("The summary is part of the stored report, not this reference layout.")).toBeNull();
  });

  it("shows a notice when the extracted resume text was capped", () => {
    renderDesk(true, {
      report: createReport({
        extraction: {
          truncated: true,
          notices: ["Only the first 7,000 characters were used."],
        },
      }),
    });

    expect(screen.getByRole("status").textContent).toBe("Only the first 7,000 characters were used.");
  });

  it("replays the marking sequence and lets Skip return to results", () => {
    vi.useFakeTimers();
    renderDesk(false, { report: createReport() });
    act(() => vi.advanceTimersByTime(6800));
    expect(screen.getByRole("heading", { name: "Resume analysis results" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Replay marking" }));
    expect(screen.getByRole("button", { name: "Skip to results" })).toBeTruthy();
    expect(document.querySelector(".resume-paper").className).toContain("is-animated");

    fireEvent.click(screen.getByRole("button", { name: "Skip to results" }));
    expect(screen.getByRole("heading", { name: "Resume analysis results" })).toBeTruthy();
    expect(document.querySelector(".resume-paper").className).toContain("is-static");
  });

  it("shows a real waiting state without fixture data and can cancel the request", () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const setPendingAnalysis = vi.fn();
    render(
      <MemoryRouter>
        <AppContext.Provider value={{
          heat: "Medium",
          setHeat: vi.fn(),
          jobDescription: "",
          report: null,
          setReport: vi.fn(),
          setFile: vi.fn(),
          setClaimToken: vi.fn(),
          pendingAnalysis: { controller, idempotencyKey: "audit-key" },
          setPendingAnalysis,
          analysisError: "",
          setAnalysisError: vi.fn(),
        }}>
          <Desk />
        </AppContext.Provider>
      </MemoryRouter>,
    );
    expect(screen.getByText("Reading your resume...")).toBeTruthy();
    expect(screen.queryByText("Alex Sample")).toBeNull();
    expect(screen.queryByText(/Design preview: sample resume/)).toBeNull();
    expect(screen.queryByText(/\d+%/u)).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel analysis" })).toBeTruthy();
    act(() => vi.advanceTimersByTime(1700));
    expect(screen.getByText("Checking your achievements...")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel analysis" }));
    expect(controller.signal.aborted).toBe(true);
    expect(setPendingAnalysis).toHaveBeenCalledWith(null);
  });

  it("switches the roast heat locally without another API request", () => {
    vi.useFakeTimers();
    const report = {
      id: "5edb02ac-7c19-48e1-a34f-54d40a8d40dc",
      sections: [{ id: "summary", heading: "SUMMARY", text: "Clear evidence is still missing." }],
      analysis: {
        overallScore: 70,
        scoreLabel: "GETTING THERE",
        roast: {
          mild: "A gentle nudge.",
          medium: "Show the evidence.",
          savage: "The evidence has gone missing.",
        },
        marks: [],
        sectionNotes: [],
        keyWeaknesses: [],
        recommendations: [],
        sentenceRewrites: [],
        categories: [],
        jobMatch: null,
      },
    };
    globalThis.fetch = vi.fn();
    renderDesk(false, { report });
    act(() => vi.advanceTimersByTime(6800));
    expect(screen.getByText("“Show the evidence.”")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Savage" }));
    expect(screen.getByText("“The evidence has gone missing.”")).toBeTruthy();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it("explains guest report expiry and how the Recent roasts list reopens it", () => {
    vi.useFakeTimers();
    const report = {
      id: "5edb02ac-7c19-48e1-a34f-54d40a8d40dc",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      sections: [],
      analysis: {
        overallScore: 70,
        scoreLabel: "GETTING THERE",
        roast: { mild: "Gentle.", medium: "Show evidence.", savage: "No evidence." },
        marks: [],
        sectionNotes: [],
        keyWeaknesses: [],
        recommendations: [],
        sentenceRewrites: [],
        categories: [],
        jobMatch: null,
      },
    };
    renderDesk(false, { report });
    act(() => vi.advanceTimersByTime(6800));

    expect(screen.getByRole("heading", { name: "Resume analysis results" })).toBeTruthy();
    expect(screen.getByText(/This guest report expires after 24 hours/i)).toBeTruthy();
    expect(screen.getByText(/Recent roasts list uses this browser's storage and guest cookie/i)).toBeTruthy();
  });

  it("shows backend error details and retries only after the rate-limit wait", () => {
    vi.useFakeTimers();
    const onAnalysisError = vi.fn();
    const onRetryRequested = vi.fn();
    renderDesk(false, {
      analysisError: {
        message: "Rate limit: retry shortly.",
        code: "AI_RATE_LIMIT",
        referenceId: "a1b2c3d4",
        retryAfterSeconds: 3,
      },
      onAnalysisError,
      onRetryRequested,
    });

    expect(screen.getByText("Error code: AI_RATE_LIMIT. Reference ID: a1b2c3d4")).toBeTruthy();
    const retry = screen.getByRole("button", { name: "Retry in 3 seconds" });
    expect(retry.disabled).toBe(true);
    act(() => vi.advanceTimersByTime(3000));
    const readyRetry = screen.getByRole("button", { name: "Retry analysis" });
    expect(readyRetry.disabled).toBe(false);
    fireEvent.click(readyRetry);
    expect(onAnalysisError).toHaveBeenCalledWith(null);
    expect(onRetryRequested).toHaveBeenCalledWith(true);
    expect(screen.getByText("Upload home")).toBeTruthy();
  });

  it("redirects an empty desk instead of showing fixture results", () => {
    renderDesk();
    expect(screen.getByText("Upload home")).toBeTruthy();
    expect(screen.queryByText(/Score: \d+ out of 100/)).toBeNull();
    expect(screen.queryByText(/Fixture score:/)).toBeNull();
  });
});
