import { useContext, useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import HeatPicker from "../components/HeatPicker.jsx";
import MarkedResume from "../components/MarkedResume.jsx";
import { AppContext } from "../App.jsx";
import { apiRequest, downloadReportPdf } from "../api.js";
import { forgetGuestRoast } from "../guestReports.js";

const STATUS_MESSAGES = [
  "Reading your resume...",
  "Checking your achievements...",
  "Looking for evidence...",
  "Preparing your reality check...",
];
const TABS = ["Fixes", "Rewrites", "Job match", "Scores"];

function reducedMotionEnabled() {
  return typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function FixesPanel({ analysis }) {
  if (!analysis) return <p>Feedback is unavailable for this report.</p>;
  return (
    <ol className="fixes-list">
      {analysis.keyWeaknesses.map((item) => (
        <li key={item.title}><strong>{item.title}</strong> {item.reason}</li>
      ))}
      {analysis.recommendations.map((item) => (
        <li key={item.title}><strong>{item.title}</strong> {item.why}</li>
      ))}
    </ol>
  );
}

function RewritesPanel({ rewrites }) {
  const [copied, setCopied] = useState(false);

  async function copySentence(text) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  if (!rewrites) return <p>Rewrites are unavailable for this report.</p>;
  return (
    <div className="rewrite-list">
      {rewrites.length === 0 && <p>No sentence rewrites were anchored to the resume text.</p>}
      {rewrites.map((rewrite) => (
        <div className="rewrite-item" key={rewrite.original}>
          <p className="rewrite-original">{rewrite.original}</p>
          <p className="rewrite-improved">{rewrite.improved}</p>
          <p className="rewrite-why">{rewrite.why}</p>
          <button className="paper-action" type="button" onClick={() => copySentence(rewrite.improved)}>
            {copied ? "Copied" : "Copy sentence"}
          </button>
          <p className="rewrite-note">Use only information you can verify. {rewrite.missingInfo.join(" ")}</p>
        </div>
      ))}
    </div>
  );
}

function JobMatchPanel({ jobMatch }) {
  if (jobMatch === null) {
    return <p className="empty-job-match">Add a job description on the upload desk to see a match.</p>;
  }
  if (!jobMatch) return <p className="empty-job-match">Job matching is unavailable for this report.</p>;
  return (
    <div className="job-match-panel">
      <p><strong>Match:</strong> {jobMatch.matchScore}/100</p>
      <p><strong>Found:</strong> {jobMatch.found.join(", ") || "No matching keywords identified."}</p>
      <p><strong>Not found:</strong> {jobMatch.missing.join(", ") || "No notable missing keywords."}</p>
      <p className="muted-copy">{jobMatch.advice}</p>
    </div>
  );
}

function ScoresPanel({ categories }) {
  if (!categories) return <p>Scores are unavailable for this report.</p>;
  return (
    <div className="scores-list">
      {categories.map((category) => (
        <details key={category.id}>
          <summary>
            <span>{category.name}</span>
            <strong>{category.status === "scored" ? category.score : "—"}</strong>
          </summary>
          {category.status === "scored" ? (
            <div className="score-bar" aria-hidden="true"><span style={{ width: `${category.score}%` }} /></div>
          ) : <p>Not enough information</p>}
          <p>{category.explanation}</p>
        </details>
      ))}
    </div>
  );
}

export default function Desk() {
  const {
    heat, setHeat, report, setReport, setFile, setClaimToken,
    pendingAnalysis, setPendingAnalysis, analysisError, setAnalysisError,
    setRetryRequested, setForceNewAnalysis,
  } = useContext(AppContext);
  const [phase, setPhase] = useState("loading");
  const [statusIndex, setStatusIndex] = useState(0);
  const [tab, setTab] = useState("Fixes");
  const [replayKey, setReplayKey] = useState(0);
  const [skipped, setSkipped] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const [retryCountdown, setRetryCountdown] = useState(0);
  const navigate = useNavigate();
  const cancelled = useRef(false);
  const replayTimer = useRef(null);
  const tabButtons = useRef(new Map());

  useEffect(() => {
    const seconds = Number(analysisError?.retryAfterSeconds) || 0;
    setRetryCountdown(seconds);
    if (seconds <= 0) return undefined;
    const timer = window.setInterval(() => {
      setRetryCountdown((remaining) => Math.max(0, remaining - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [analysisError]);

  useEffect(() => {
    cancelled.current = false;
    if (analysisError) {
      setPhase("error");
      return () => { cancelled.current = true; };
    }
    if (pendingAnalysis) {
      setPhase("loading");
      setStatusIndex(0);
      const statusTimer = window.setInterval(() => {
        setStatusIndex((index) => (index + 1) % STATUS_MESSAGES.length);
      }, 1700);
      return () => {
        cancelled.current = true;
        window.clearInterval(statusTimer);
      };
    }
    if (report) {
      setSkipped(false);
      setStatusIndex(1);
      if (reducedMotionEnabled()) {
        setSkipped(true);
        setPhase("results");
        return () => { cancelled.current = true; };
      }
      setPhase("marking");
      const resultTimer = window.setTimeout(
        () => setPhase("results"),
        markingDuration(report),
      );
      return () => {
        cancelled.current = true;
        window.clearTimeout(resultTimer);
        window.clearTimeout(replayTimer.current);
      };
    }
    return undefined;
  }, [analysisError, pendingAnalysis, report]);

  function skipToResults() {
    setSkipped(true);
    setPhase("results");
    setReplayKey((value) => value + 1);
  }

  function replay() {
    if (reducedMotionEnabled()) {
      setSkipped(true);
      setPhase("results");
      return;
    }
    setSkipped(false);
    setPhase("marking");
    setReplayKey((value) => value + 1);
    window.clearTimeout(replayTimer.current);
    replayTimer.current = window.setTimeout(() => setPhase("results"), markingDuration(report));
  }

  function moveTabFocus(event, index) {
    let nextIndex;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % TABS.length;
    else if (event.key === "ArrowLeft") nextIndex = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = TABS.length - 1;
    else return;
    event.preventDefault();
    const nextTab = TABS[nextIndex];
    setTab(nextTab);
    tabButtons.current.get(nextTab)?.focus();
  }

  const showingResults = phase === "results";
  const analysis = report?.analysis;
  const roast = analysis?.roast?.[heat.toLowerCase()] || "Roast text is unavailable for this report.";

  if (!report && !pendingAnalysis && !analysisError) return <Navigate to="/" replace />;

  async function downloadPdf() {
    if (!report) return;
    setPdfError("");
    try {
      await downloadReportPdf(report.id, heat, report.originalFilename);
    } catch (error) {
      setPdfError(error.message);
    }
  }

  async function deleteReport() {
    if (!report || !window.confirm("Permanently delete this report?")) return;
    setPdfError("");
    try {
      await apiRequest(`/api/resumes/${report.id}`, { method: "DELETE" });
      setReport(null);
      setClaimToken(null);
      sessionStorage.removeItem("pendingGuestClaim");
      forgetGuestRoast(report.id);
      navigate("/");
    } catch (error) {
      setPdfError(error.message);
    }
  }

  return (
    <main className="desk-layout">
      <section className="desk-paper-wrap">
        <MarkedResume
          key={replayKey}
          heat={heat}
          report={report}
          replayKey={replayKey}
          animate={!skipped && !pendingAnalysis && !analysisError}
        />
      </section>

      <aside className="desk-side">
        {phase === "error" ? (
          <div className="analysis-status" role="alert">
            <h1>The analysis did not finish.</h1>
            <p>{analysisError.message}</p>
            {(analysisError.code || analysisError.referenceId) && (
              <p className="error-reference">
                {analysisError.code && <>Error code: {analysisError.code}. </>}
                {analysisError.referenceId && <>Reference ID: {analysisError.referenceId}</>}
              </p>
            )}
            <button
              type="button"
              className="outline-button"
              disabled={retryCountdown > 0}
              onClick={() => {
                setAnalysisError(null);
                setRetryRequested(true);
                navigate("/");
              }}
            >
              {retryCountdown > 0 ? `Retry in ${retryCountdown} seconds` : "Retry analysis"}
            </button>
            <button type="button" className="text-button" onClick={() => {
              setAnalysisError(null);
              navigate("/");
            }}>Back to upload</button>
          </div>
        ) : !showingResults ? (
          <div className="analysis-status" role="status" aria-live="polite">
            <h1>{phase === "loading" ? STATUS_MESSAGES[statusIndex] : STATUS_MESSAGES[1]}</h1>
            <p className="ink-wet">The ink is still wet.</p>
            {phase === "marking" ? (
              <button type="button" className="outline-button" onClick={skipToResults}>Skip to results</button>
            ) : (
              <button
                type="button"
                className="text-button cancel-button"
                onClick={() => {
                  pendingAnalysis?.controller.abort();
                  setPendingAnalysis(null);
                  cancelled.current = true;
                  navigate("/");
                }}
              >
                Cancel analysis
              </button>
            )}
          </div>
        ) : (
          <div className="result-content">
            <h1 className="visually-hidden">Resume analysis results</h1>
            <blockquote className="roast-quote">“{roast}”</blockquote>
            {report?.duplicate && (
              <p className="duplicate-report-note" role="status">
                This resume already has a saved roast. {report.roastAgainAvailable
                  ? "Open it here, or choose Roast again to spend an available analysis."
                  : "Your analysis allowance is exhausted, but this saved report remains available."}
              </p>
            )}
            <p className="assessment-disclaimer">
              An AI score is an assessment of this document, not a hiring decision or a prediction of employment.
            </p>
            {report?.extraction?.notices?.map((notice) => (
              <p className="extraction-notice" key={notice} role="status">{notice}</p>
            ))}
            <HeatPicker value={heat} onChange={setHeat} dark />
            <div className="result-tabs" role="tablist" aria-label="Report sections">
              {TABS.map((item) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === item}
                  aria-controls={`panel-${item.toLowerCase().replace(" ", "-")}`}
                  id={`tab-${item.toLowerCase().replace(" ", "-")}`}
                  className={tab === item ? "active" : ""}
                  tabIndex={tab === item ? 0 : -1}
                  key={item}
                  ref={(element) => {
                    if (element) tabButtons.current.set(item, element);
                    else tabButtons.current.delete(item);
                  }}
                  onKeyDown={(event) => moveTabFocus(event, TABS.indexOf(item))}
                  onClick={() => setTab(item)}
                >
                  {item}
                </button>
              ))}
            </div>
            {TABS.map((item) => (
              <section
                className="tab-panel"
                role="tabpanel"
                id={`panel-${item.toLowerCase().replace(" ", "-")}`}
                aria-labelledby={`tab-${item.toLowerCase().replace(" ", "-")}`}
                tabIndex={0}
                hidden={tab !== item}
                key={item}
              >
                {item === "Fixes" && <FixesPanel analysis={analysis} />}
                {item === "Rewrites" && <RewritesPanel rewrites={analysis.sentenceRewrites} />}
                {item === "Job match" && <JobMatchPanel jobMatch={analysis.jobMatch} />}
                {item === "Scores" && <ScoresPanel categories={analysis.categories} />}
              </section>
            ))}
            <div className="desk-actions">
              {report?.duplicate && report.roastAgainAvailable && (
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => {
                    setForceNewAnalysis(true);
                    navigate("/");
                  }}
                >
                  Roast again
                </button>
              )}
              <button
                type="button"
                className="primary-button"
                disabled={!report}
                onClick={downloadPdf}
                title={!report ? "PDF reporting requires a real analysis" : undefined}
              >
                Download PDF report
              </button>
              <button type="button" className="outline-button" onClick={replay}>Replay marking</button>
              <button
                type="button"
                className="outline-button"
                onClick={() => {
                  setReport(null);
                  setFile(null);
                  navigate("/");
                }}
              >
                Roast another
              </button>
              {report && (
                <button type="button" className="text-button" onClick={deleteReport}>
                  Delete this report
                </button>
              )}
            </div>
            {pdfError && <p className="form-error" role="alert">{pdfError}</p>}
            {report?.expiresAt && (
              <p className="guest-retention-note">
                This guest report expires after 24 hours. <Link to="/register">Register</Link> or <Link to="/login">sign in</Link> to keep it. The Recent roasts list uses this browser's storage and guest cookie to reopen it.
              </p>
            )}
            {report && !report.expiresAt && (
              <p className="guest-retention-note">This report is saved to your account until you delete it.</p>
            )}
          </div>
        )}
      </aside>
      <span className="visually-hidden">
        {analysis
          ? `Score: ${analysis.overallScore} out of 100, ${analysis.scoreLabel}.`
          : null}
      </span>
    </main>
  );
}

function markingDuration(report) {
  const marks = report?.analysis?.marks?.length ?? 0;
  const sectionNotes = report?.analysis?.sectionNotes?.length ?? 0;
  return Math.max(6800, 2200 + marks * 900 + sectionNotes * 500);
}
