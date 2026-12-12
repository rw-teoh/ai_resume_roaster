import { useContext, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AppContext } from "../App.jsx";
import { apiRequest } from "../api.js";

export default function Privacy() {
  const { user, setUser } = useContext(AppContext);
  const [message, setMessage] = useState("");
  const [providerInfo, setProviderInfo] = useState(null);
  const [providerError, setProviderError] = useState("");

  useEffect(() => {
    apiRequest("/api/resumes/ai-info")
      .then(setProviderInfo)
      .catch((error) => setProviderError(error.message));
  }, []);

  async function deleteAccount() {
    if (!window.confirm("Permanently delete your account, sessions, and saved reports? This cannot be undone.")) return;
    setMessage("");
    try {
      await apiRequest("/api/auth/account", { method: "DELETE" });
      setUser(null);
      setMessage("Your account and saved reports were deleted.");
    } catch (error) {
      setMessage(error.message || "The account could not be deleted.");
    }
  }

  return (
    <main className="privacy-page">
      <article className="privacy-paper paper-drop">
        <h1>Your resume, handled plainly</h1>
        <p>
          The browser does not upload your selected file until you submit the form and check the provider
          consent box. The backend validates PDF/DOCX content, extracts text in memory, and never stores the
          original file.
        </p>
        <h2>AI processing and provider data</h2>
        <p>
          Before you submit, the page names the configured AI provider and displays its data-use notice.
          Extracted resume sections and any job description are sent to that provider only after consent.
          For signed-in users, the optional About you fields (role type, industry, experience level, target role,
          and country) are also sent as context to tailor advice; full name and email are not sent.
          Email addresses, phone numbers, and street addresses are redacted by default, but this cannot remove
          every identifying detail. You can turn redaction off before sending.
        </p>
        {providerInfo?.disclosure && (
          <p><strong>Current provider disclosure:</strong> {providerInfo.disclosure}</p>
        )}
        {providerError && <p role="alert">The current provider disclosure could not be loaded: {providerError}</p>}
        <p>
          The selected model, provider rules, quotas, and data retention can change. Review the current
          provider terms before submitting personal information.
        </p>
        <p>
          Guest reports are stored for 24 hours and can be claimed into an account during that period.
          Account reports are stored until you delete them. The uploaded filename, extracted sections needed
          to render the marked resume, and analysis are saved; the original upload is not. Deleting a report or account
          permanently removes its stored data.
        </p>
        <h2>Accounts and security</h2>
        <p>
          Registration trims and lower-cases the address, checks its format and asks DNS whether its domain has
          mail routing (MX) or an address record (A). Disposable domains are blocked and common domain typos may
          receive a suggestion. The app does not contact an SMTP server or confirm that the address belongs to you.
          If DNS is unavailable or times out, registration is allowed. A new account is signed in immediately;
          email addresses are not marked as verified, and there is no unverified-account cleanup.
          Sign-in uses short-lived access cookies and rotating refresh cookies marked HttpOnly, SameSite=Strict,
          and Secure in production. State-changing requests use a CSRF token. Passwords are hashed with bcrypt.
          Password reset is available only when a real email provider is configured; it sends a short-lived reset link.
        </p>
        {user && (
          <section className="account-deletion">
            <h2>Delete your account</h2>
            <p>This permanently removes your account, sessions, and saved reports.</p>
            <button type="button" className="outline-button" onClick={deleteAccount}>Delete account</button>
            {message && <p role="status">{message}</p>}
          </section>
        )}
        <h2>Limits and caveats</h2>
        <p>
          AI feedback is an assessment of this document, not a hiring decision or a prediction of employment.
          ATS and readability scores are text-based estimates; scanned PDFs are not supported. The marked
          resume is re-typeset from extracted text and does not preserve the original document layout.
        </p>
        <Link className="text-link" to="/">Return to the desk</Link>
      </article>
    </main>
  );
}
