import { useContext, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import DropZone from "../components/DropZone.jsx";
import HeatPicker from "../components/HeatPicker.jsx";
import { AppContext } from "../App.jsx";
import { apiRequest } from "../api.js";
import { getRecentGuestRoasts, rememberGuestRoast } from "../guestReports.js";

export default function Home() {
  const {
    file, setFile, heat, setHeat, jobDescription, setJobDescription,
    user, setReport, setClaimToken, claimNotice, consent, setConsent,
    setPendingAnalysis, analysisError, setAnalysisError,
    idempotencyKey, setIdempotencyKey, retryRequested, setRetryRequested,
    forceNewAnalysis, setForceNewAnalysis,
  } = useContext(AppContext);
  const [redactPersonalInfo, setRedactPersonalInfo] = useState(true);
  const [providerInfo, setProviderInfo] = useState(null);
  const [quota, setQuota] = useState(null);
  const [serviceError, setServiceError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [recentGuestRoasts, setRecentGuestRoasts] = useState(() => getRecentGuestRoasts());
  const [openingRecentId, setOpeningRecentId] = useState("");
  const previousInput = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    setProviderInfo(null);
    setQuota(null);
    setServiceError("");
    apiRequest("/api/resumes/ai-info")
      .then((result) => { if (active) setProviderInfo(result); })
      .catch((error) => { if (active) setServiceError(error.message); });
    apiRequest("/api/resumes/quota")
      .then((result) => { if (active) setQuota(result); })
      .catch((error) => { if (active) setServiceError(error.message); });
    return () => { active = false; };
  }, [user?.id]);

  useEffect(() => {
    const currentInput = [file, heat, jobDescription, redactPersonalInfo];
    if (previousInput.current
        && currentInput.some((value, index) => value !== previousInput.current[index])) {
      setIdempotencyKey("");
    }
    previousInput.current = currentInput;
  }, [file, heat, jobDescription, redactPersonalInfo, setIdempotencyKey]);

  async function runAnalysis(roastAgain = false) {
    if (!file || !consent) return;
    if (!providerInfo?.configured) return;
    setSubmitting(true);
    setAnalysisError(null);
    const requestKey = idempotencyKey || crypto.randomUUID();
    setIdempotencyKey(requestKey);
    const controller = new AbortController();
    const formData = new FormData();
    formData.set("file", file);
    formData.set("consent", "true");
    formData.set("heat", heat);
    formData.set("jobDescription", jobDescription);
    formData.set("redactPersonalInfo", String(redactPersonalInfo));
    formData.set("roastAgain", String(roastAgain));
    formData.set("idempotencyKey", requestKey);
    setPendingAnalysis({ controller, idempotencyKey: requestKey });
    navigate("/desk");
    try {
      const result = await apiRequest("/api/resumes/analyze", {
        method: "POST",
        headers: { "Idempotency-Key": requestKey },
        body: formData,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setReport(result);
      if (result.claimToken) {
        setRecentGuestRoasts(rememberGuestRoast(result));
      }
      const recent = getRecentGuestRoasts().find((item) => item.reportId === result.id);
      setClaimToken(result.claimToken || recent?.claimToken || null);
      if (result.quota) setQuota(result.quota);
      setIdempotencyKey("");
      setPendingAnalysis((current) => current?.controller === controller ? null : current);
    } catch (error) {
      setPendingAnalysis((current) => current?.controller === controller ? null : current);
      if (!controller.signal.aborted) {
        setAnalysisError({
          message: error.message || "The analysis could not be completed.",
          code: error.code || "ANALYSIS_FAILED",
          referenceId: error.referenceId,
          retryAfterSeconds: error.retryAfterSeconds,
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  useEffect(() => {
    if (!forceNewAnalysis || !providerInfo?.configured || !quota) return;
    setForceNewAnalysis(false);
    void runAnalysis(true);
  }, [forceNewAnalysis, providerInfo, quota, setForceNewAnalysis]);

  useEffect(() => {
    if (!retryRequested) return;
    if (providerInfo?.configured && quota?.remaining) {
      setRetryRequested(false);
      void runAnalysis();
      return;
    }
    if (serviceError || (providerInfo && (!providerInfo.configured || !quota?.remaining))) {
      setRetryRequested(false);
      setAnalysisError({
        message: serviceError || "Analysis cannot be retried until the provider and daily allowance are available.",
        code: providerInfo?.configured ? "ANALYSIS_UNAVAILABLE" : "AI_NOT_CONFIGURED",
      });
    }
  }, [retryRequested, providerInfo, quota, serviceError]);

  function submit(event) {
    event.preventDefault();
    void runAnalysis();
  }

  async function openRecent(reportId) {
    setOpeningRecentId(reportId);
    setServiceError("");
    try {
      const savedReport = await apiRequest(`/api/resumes/${encodeURIComponent(reportId)}`);
      const entry = getRecentGuestRoasts().find((item) => item.reportId === reportId);
      setReport(savedReport);
      setClaimToken(entry?.claimToken || null);
      setHeat(savedReport.heatDefault || "Medium");
      navigate("/desk");
    } catch (error) {
      setServiceError(error.message);
    } finally {
      setOpeningRecentId("");
    }
  }

  return (
    <main className="home-layout">
      <section className="home-intro">
        <h1>The editor is still up.</h1>
        <p>Leave your resume under the lamp. It comes back covered in red ink, with every correction explained.</p>
        <p className="quota-copy" aria-live="polite">
          {quota
            ? `Roasts remaining today: ${quota.remaining} of ${quota.limit}`
            : serviceError || "Checking today's roast allowance..."}
        </p>
        {quota && quota.remaining === 0 && (
          <p className="quota-copy">You can still open saved reports or check whether this resume already has a roast.</p>
        )}
        {claimNotice && <p className="quota-copy" role="status">{claimNotice}</p>}
        {!user && recentGuestRoasts.length > 0 && (
          <section className="recent-guest-roasts" aria-label="Recent roasts">
            <h2>Recent roasts</h2>
            <ul>
              {recentGuestRoasts.map((item) => (
                <li key={item.reportId}>
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => openRecent(item.reportId)}
                    disabled={openingRecentId === item.reportId}
                  >
                    {openingRecentId === item.reportId ? "Opening..." : item.originalFilename}
                  </button>
                  <span>Expires {new Date(item.expiresAt).toLocaleString()}.</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </section>

      <form className="upload-paper paper-drop" onSubmit={submit} aria-label="Resume analysis">
        <DropZone file={file} onFileChange={setFile} />
        <HeatPicker value={heat} onChange={setHeat} />
        <div className="consent-block">
          <label className="consent-label">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
              required
            />
            <span>
              I agree that my extracted resume text, optional job description, and the profile fields I choose to provide will be sent to{" "}
              <strong>{providerInfo?.providerName || "the configured AI provider"}</strong> for feedback.
              Full name and email are not sent to the AI.
              The original file is not stored. Its filename, extracted text, and analysis are stored.
              Guest reports are stored for 24 hours; account reports stay until deleted. I can delete a
              report or account at any time.
            </span>
          </label>
          <label className="consent-label redaction-option">
            <input
              type="checkbox"
              checked={redactPersonalInfo}
              onChange={(event) => setRedactPersonalInfo(event.target.checked)}
            />
            <span>Redact email addresses, phone numbers, and street addresses before sending (recommended).</span>
          </label>
          {providerInfo?.disclosure && (
            <details className="provider-terms">
              <summary>Provider terms and temporary logging</summary>
              <p>{providerInfo.disclosure}</p>
            </details>
          )}
          <p>
            <Link to="/privacy">Read the privacy details</Link>
          </p>
        </div>
        {serviceError && <p className="form-error" role="alert">{serviceError}</p>}
        {analysisError && (
          <p className="form-error" role="alert">
            {analysisError.message}
            {analysisError.referenceId && <span> Reference ID: {analysisError.referenceId}</span>}
          </p>
        )}
        <button
          className="primary-button submit-button"
          type="submit"
          disabled={!file || !consent || submitting || !providerInfo?.configured}
        >
          {submitting ? "The editor is reading..." : quota?.remaining ? "Hand it to the editor" : "Check for a saved roast"}
        </button>
        {!providerInfo?.configured && providerInfo && (
          <p className="provider-disclosure provider-status" role="status">
            AI analysis is not enabled. The site operator must configure a provider, model, and key before you can submit.
          </p>
        )}
      </form>

      <aside className="job-sticky">
        <label htmlFor="job-description">Applying for something?</label>
        <p>Optional. Paste the job description and the editor checks your fit.</p>
        <textarea
          id="job-description"
          rows="7"
          maxLength={6000}
          value={jobDescription}
          onChange={(event) => setJobDescription(event.target.value)}
          placeholder="Paste job description"
        />
        <span className="character-count">{jobDescription.length.toLocaleString()} / 6,000</span>
      </aside>
    </main>
  );
}
