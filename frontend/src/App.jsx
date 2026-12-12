import { createContext, useEffect, useMemo, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import Header from "./components/Header.jsx";
import Home from "./pages/Home.jsx";
import Desk from "./pages/Desk.jsx";
import Reports from "./pages/Reports.jsx";
import Auth from "./pages/Auth.jsx";
import Privacy from "./pages/Privacy.jsx";
import Account from "./pages/Account.jsx";
import { ApiError, apiRequest, getCurrentUser } from "./api.js";
import { getRecentGuestRoasts, rememberGuestRoast, forgetGuestRoast } from "./guestReports.js";

export const AppContext = createContext(null);

export default function App() {
  const [file, setFile] = useState(null);
  const [heat, setHeat] = useState("Medium");
  const [jobDescription, setJobDescription] = useState("");
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [report, setReport] = useState(null);
  const [consent, setConsent] = useState(false);
  const [claimToken, setClaimToken] = useState(null);
  const [claimNotice, setClaimNotice] = useState("");
  const [pendingAnalysis, setPendingAnalysis] = useState(null);
  const [analysisError, setAnalysisError] = useState(null);
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [retryRequested, setRetryRequested] = useState(false);
  const [forceNewAnalysis, setForceNewAnalysis] = useState(false);

  useEffect(() => {
    getCurrentUser()
      .then(setUser)
      .catch((error) => {
        if (!(error instanceof ApiError) || error.code !== "UNAUTHENTICATED") {
          console.error("Could not load current account", { code: error?.code || "UNKNOWN" });
        }
      })
      .finally(() => setAuthReady(true));
  }, []);

  useEffect(() => {
    const stored = sessionStorage.getItem("pendingGuestClaim");
    if (stored) {
      try {
        const legacy = JSON.parse(stored);
        rememberGuestRoast(legacy);
        sessionStorage.removeItem("pendingGuestClaim");
      } catch {
        sessionStorage.removeItem("pendingGuestClaim");
      }
    }
    const pending = getRecentGuestRoasts()[0];
    if (!pending) return;
    try {
      setClaimToken(pending.claimToken);
      apiRequest(`/api/resumes/${encodeURIComponent(pending.reportId)}`)
        .then(setReport)
        .catch((error) => {
          if (error.code === "REPORT_NOT_FOUND") {
            forgetGuestRoast(pending.reportId);
            setClaimNotice("This guest report expired or is no longer available, so it cannot be claimed.");
          } else {
            console.error("Could not restore the pending guest report", { code: error?.code || "UNKNOWN" });
          }
        });
    } catch {
      forgetGuestRoast(pending.reportId);
      setClaimNotice("The guest report details could not be read. The report may not be recoverable.");
    }
  }, []);

  const context = useMemo(
    () => ({
      file, setFile, heat, setHeat, jobDescription, setJobDescription,
      user, setUser, authReady, report, setReport, consent, setConsent,
      claimToken, setClaimToken, claimNotice, setClaimNotice,
      pendingAnalysis, setPendingAnalysis, analysisError, setAnalysisError,
      idempotencyKey, setIdempotencyKey, retryRequested, setRetryRequested,
      forceNewAnalysis, setForceNewAnalysis,
    }),
    [file, heat, jobDescription, user, authReady, report, claimToken, claimNotice,
      consent, pendingAnalysis, analysisError, idempotencyKey, retryRequested,
      forceNewAnalysis],
  );

  return (
    <AppContext.Provider value={context}>
      <div className="app-shell">
        <Header />
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/desk" element={<Desk />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/login" element={<Auth key="login" mode="login" />} />
          <Route path="/register" element={<Auth key="register" mode="register" />} />
          <Route path="/reset-password" element={<Auth key="reset-password" mode="reset-password" />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/account" element={<Account />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
    </AppContext.Provider>
  );
}
