import { useContext, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AppContext } from "../App.jsx";
import { apiRequest } from "../api.js";
import { clearGuestRoasts, forgetGuestRoast, getRecentGuestRoasts } from "../guestReports.js";
import { suggestEmailCorrection } from "../emailSuggestions.js";

const ROLE_TYPES = ["Student", "Employee", "Job seeker", "Freelancer", "Career changer", "Other"];
const EXPERIENCE_LEVELS = ["Student/no experience", "0-2 years", "3-5 years", "6-10 years", "10+ years"];

export default function Auth({ mode }) {
  const registering = mode === "register";
  const [searchParams] = useSearchParams();
  const [step, setStep] = useState(registering ? "account" : mode === "reset-password" ? "reset-password" : "login");
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [roleType, setRoleType] = useState("");
  const [industry, setIndustry] = useState("");
  const [experienceLevel, setExperienceLevel] = useState("");
  const [targetRole, setTargetRole] = useState("");
  const [country, setCountry] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [resetToken] = useState(() => mode === "reset-password" ? searchParams.get("token") || "" : "");
  const [passwordResetAvailable, setPasswordResetAvailable] = useState(false);
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { setUser, setClaimToken, setClaimNotice } = useContext(AppContext);
  const navigate = useNavigate();
  const emailSuggestion = suggestEmailCorrection(email);

  useEffect(() => {
    if (mode !== "login") return undefined;
    let active = true;
    apiRequest("/api/auth/capabilities")
      .then((result) => {
        if (active) setPasswordResetAvailable(Boolean(result.passwordResetAvailable));
      })
      .catch(() => {
        if (active) setPasswordResetAvailable(false);
      });
    return () => { active = false; };
  }, [mode]);

  useEffect(() => {
    if (mode === "reset-password" && searchParams.has("token")) {
      navigate("/reset-password", { replace: true });
    }
  }, [mode, navigate, searchParams]);

  async function claimGuestReports() {
    const pending = getRecentGuestRoasts();
    const failed = [];
    for (const item of pending) {
      try {
        await apiRequest(`/api/resumes/${encodeURIComponent(item.reportId)}/claim`, {
          method: "POST",
          body: { claimToken: item.claimToken },
        });
        forgetGuestRoast(item.reportId);
      } catch (error) {
        if (error.code === "REPORT_NOT_FOUND") forgetGuestRoast(item.reportId);
        else failed.push(error.message);
      }
    }
    if (pending.length && !failed.length) clearGuestRoasts();
    if (failed.length) {
      setClaimNotice(`You are signed in, but ${failed.length} guest report${failed.length === 1 ? "" : "s"} could not be claimed. ${failed[0]}`);
    }
    setClaimToken(null);
  }

  async function submitLogin(event) {
    event.preventDefault();
    setMessage("");
    setSubmitting(true);
    try {
      const result = await apiRequest("/api/auth/login", {
        method: "POST",
        body: { email, password },
      });
      setUser(result.user);
      await claimGuestReports();
      navigate("/reports");
    } catch (error) {
      setMessage(error.message || "The request could not be completed.");
    } finally {
      setSubmitting(false);
    }
  }

  async function submitRegistration(event) {
    event.preventDefault();
    setMessage("");
    if (password.length < 10) {
      setMessage("Use a password with at least 10 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setMessage("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const result = await apiRequest("/api/auth/register", {
        method: "POST",
        body: {
          email,
          fullName,
          roleType,
          industry,
          experienceLevel,
          targetRole,
          country,
          password,
          confirmPassword,
        },
      });
      setUser(result.user);
      if (result.emailSuggestion) {
        setClaimNotice(`Did you mean ${result.emailSuggestion}? Your account was created using ${result.user.email}; mailbox ownership is not confirmed.`);
      }
      await claimGuestReports();
      navigate("/reports");
    } catch (error) {
      if (["EMAIL_DOMAIN_INVALID", "DISPOSABLE_EMAIL", "EMAIL_TYPO_SUGGESTION"].includes(error.code)
          || (error.code === "INVALID_INPUT" && /email/iu.test(error.message))) {
        setStep("account");
      }
      setMessage(error.message || "The request could not be completed.");
    } finally {
      setSubmitting(false);
    }
  }

  async function requestPasswordReset(event) {
    event.preventDefault();
    setMessage("");
    setSubmitting(true);
    try {
      const result = await apiRequest("/api/auth/password-reset", {
        method: "POST",
        body: { email },
      });
      setStep("reset-requested");
      setMessage(result.message);
    } catch (error) {
      setMessage(error.message || "A reset code could not be sent.");
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmPasswordReset(event) {
    event.preventDefault();
    setMessage("");
    setSubmitting(true);
    try {
      await apiRequest("/api/auth/password-reset/confirm", {
        method: "POST",
        body: { token: resetToken, password },
      });
      setStep("reset-complete");
      setPassword("");
      setMessage("Password updated. Sign in with your new password.");
    } catch (error) {
      setMessage(error.message || "The password could not be reset.");
    } finally {
      setSubmitting(false);
    }
  }

  function continueToProfile(event) {
    event.preventDefault();
    setMessage("");
    if (password.length < 10) {
      setMessage("Use a password with at least 10 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setMessage("Passwords do not match.");
      return;
    }
    setStep("profile");
  }

  return (
    <main className="auth-page">
      {step === "login" && (
        <form className="auth-paper paper-drop" onSubmit={submitLogin}>
          <h1>Back at the desk?</h1>
          <p>Sign in to find your saved reports.</p>
          <label htmlFor="auth-email">Email</label>
          <input id="auth-email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
          <label htmlFor="auth-password">Password</label>
          <input id="auth-password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
          {passwordResetAvailable
            ? <button className="text-button" type="button" onClick={() => { setStep("reset-request"); setMessage(""); }}>Forgot password?</button>
            : <p className="auth-hint">Password reset is unavailable until email delivery is configured.</p>}
          {message && <p className="auth-message" role="alert">{message}</p>}
          <button className="primary-button" type="submit" disabled={submitting}>{submitting ? "Please wait..." : "Sign in"}</button>
          <p className="auth-switch">New to the desk? <Link to="/register">Register</Link></p>
        </form>
      )}

      {step === "account" && (
        <form className="auth-paper paper-drop" onSubmit={continueToProfile}>
          <h1>Open a filing drawer</h1>
          <p>Create an account to keep your reports.</p>
          <label htmlFor="auth-name">Full name</label>
          <input id="auth-name" autoComplete="name" required maxLength={120} value={fullName} onChange={(event) => setFullName(event.target.value)} />
          <small>Used for your account profile; it is not sent to the AI provider.</small>
          <label htmlFor="auth-email">Email</label>
          <input id="auth-email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} onBlur={() => setEmail((value) => value.trim().toLowerCase())} />
          <small>Used for sign-in. We check its format and mail domain, but do not confirm mailbox ownership.</small>
          {emailSuggestion && (
            <p className="auth-hint" role="status">
              Did you mean <strong>{emailSuggestion}</strong>? You can use that address or continue with the one entered.
              <button className="text-button" type="button" onClick={() => setEmail(emailSuggestion)}>Use suggested address</button>
            </p>
          )}
          <label htmlFor="auth-password">Password</label>
          <input id="auth-password" type="password" autoComplete="new-password" minLength={10} required value={password} onChange={(event) => setPassword(event.target.value)} />
          <label htmlFor="auth-confirm">Confirm password</label>
          <input id="auth-confirm" type="password" autoComplete="new-password" minLength={10} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} aria-invalid={Boolean(confirmPassword && password !== confirmPassword)} />
          {message && <p className="auth-message" role="alert">{message}</p>}
          <button className="primary-button" type="submit">Continue to About you</button>
          <p className="auth-switch">Already registered? <Link to="/login">Sign in</Link></p>
        </form>
      )}

      {step === "profile" && (
        <form className="auth-paper paper-drop" onSubmit={submitRegistration}>
          <h1>About you</h1>
          <p>These details tailor feedback. Your profile context is sent with a resume analysis.</p>
          <p>Account email: {email}</p>
          <label htmlFor="profile-role-type">I am a</label>
          <select id="profile-role-type" required value={roleType} onChange={(event) => setRoleType(event.target.value)}>
            <option value="">Choose one</option>
            {ROLE_TYPES.map((value) => <option key={value}>{value}</option>)}
          </select>
          <label htmlFor="profile-industry">Field or industry <span>(optional)</span></label>
          <input id="profile-industry" maxLength={120} value={industry} onChange={(event) => setIndustry(event.target.value)} />
          <small>Optional; helps tailor examples to your field.</small>
          <label htmlFor="profile-experience">Experience level</label>
          <select id="profile-experience" required value={experienceLevel} onChange={(event) => setExperienceLevel(event.target.value)}>
            <option value="">Choose one</option>
            {EXPERIENCE_LEVELS.map((value) => <option key={value}>{value}</option>)}
          </select>
          <label htmlFor="profile-target-role">Target role <span>(optional)</span></label>
          <input id="profile-target-role" maxLength={120} value={targetRole} onChange={(event) => setTargetRole(event.target.value)} />
          <small>Optional; helps focus skills and experience feedback.</small>
          <label htmlFor="profile-country">Country <span>(optional)</span></label>
          <input id="profile-country" maxLength={80} value={country} onChange={(event) => setCountry(event.target.value)} />
          <small>Optional; helps interpret local resume conventions.</small>
          {message && <p className="auth-message" role="alert">{message}</p>}
          <button className="primary-button" type="submit" disabled={submitting}>{submitting ? "Creating account..." : "Create account and sign in"}</button>
          <button className="text-button" type="button" onClick={() => setStep("account")}>Back</button>
        </form>
      )}

      {step === "reset-request" && (
        <form className="auth-paper paper-drop" onSubmit={requestPasswordReset}>
          <h1>Reset your password</h1>
          <p>We will email a secure reset link if an account exists.</p>
          <label htmlFor="auth-email">Email</label>
          <input id="auth-email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} onBlur={() => setEmail((value) => value.trim().toLowerCase())} />
          {message && <p className="auth-message" role="status">{message}</p>}
          <button className="primary-button" type="submit" disabled={submitting}>{submitting ? "Sending..." : "Send reset link"}</button>
          <button className="text-button" type="button" onClick={() => setStep("login")}>Back to sign in</button>
        </form>
      )}

      {step === "reset-requested" && (
        <section className="auth-paper paper-drop">
          <h1>Check your inbox</h1>
          <p role="status">{message}</p>
          <p>If the address belongs to an account, a time-limited password reset link is on its way.</p>
          <Link className="text-link" to="/login">Back to sign in</Link>
        </section>
      )}

      {step === "reset-password" && (
        <form className="auth-paper paper-drop" onSubmit={confirmPasswordReset}>
          <h1>Choose a new password</h1>
          {resetToken
            ? <p>This secure link expires after 10 minutes.</p>
            : <p role="alert">This reset link is missing or invalid. Request a new one from Sign in.</p>}
          <label htmlFor="reset-password">New password</label>
          <input id="reset-password" type="password" autoComplete="new-password" minLength={10} required value={password} onChange={(event) => setPassword(event.target.value)} />
          {message && <p className="auth-message" role="status">{message}</p>}
          <button className="primary-button" type="submit" disabled={submitting || !resetToken}>{submitting ? "Updating..." : "Update password"}</button>
        </form>
      )}

      {step === "reset-complete" && (
        <section className="auth-paper paper-drop">
          <h1>Password updated</h1>
          <p role="status">{message}</p>
          <Link className="primary-link" to="/login">Sign in</Link>
        </section>
      )}
    </main>
  );
}
