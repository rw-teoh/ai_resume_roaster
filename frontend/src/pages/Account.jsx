import { useContext, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AppContext } from "../App.jsx";
import { apiRequest, clearCsrfToken } from "../api.js";

const ROLE_TYPES = ["Student", "Employee", "Job seeker", "Freelancer", "Career changer", "Other"];
const EXPERIENCE_LEVELS = ["Student/no experience", "0-2 years", "3-5 years", "6-10 years", "10+ years"];

export default function Account() {
  const { user, setUser, authReady, setReport, setClaimToken } = useContext(AppContext);
  const [profile, setProfile] = useState({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (user) setProfile({
      fullName: user.fullName || "",
      roleType: user.roleType || "",
      industry: user.industry || "",
      experienceLevel: user.experienceLevel || "",
      targetRole: user.targetRole || "",
      country: user.country || "",
    });
  }, [user]);

  function change(field, value) {
    setProfile((current) => ({ ...current, [field]: value }));
  }

  async function saveProfile(event) {
    event.preventDefault();
    setMessage("");
    setBusy(true);
    try {
      const result = await apiRequest("/api/auth/me/profile", {
        method: "PATCH",
        body: Object.fromEntries(Object.entries(profile).map(([field, value]) => [field, value.trim() || null])),
      });
      setUser(result.user);
      setMessage("Profile saved.");
    } catch (error) {
      setMessage(error.message || "The profile could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function clearProfile() {
    if (!window.confirm("Remove your profile details used to tailor feedback?")) return;
    setMessage("");
    setBusy(true);
    try {
      const result = await apiRequest("/api/auth/me/profile", {
        method: "PATCH",
        body: {
          fullName: null,
          roleType: null,
          industry: null,
          experienceLevel: null,
          targetRole: null,
          country: null,
        },
      });
      setUser(result.user);
      setMessage("Profile details removed.");
    } catch (error) {
      setMessage(error.message || "The profile details could not be removed.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteAccount() {
    if (!window.confirm("Permanently delete your account, sessions, and saved reports? This cannot be undone.")) return;
    setBusy(true);
    setMessage("");
    try {
      await apiRequest("/api/auth/account", { method: "DELETE" });
      clearCsrfToken();
      setUser(null);
      setReport(null);
      setClaimToken(null);
      navigate("/");
    } catch (error) {
      setMessage(error.message || "The account could not be deleted.");
      setBusy(false);
    }
  }

  if (!authReady) return <main className="account-page"><p role="status">Checking your account...</p></main>;
  if (!user) return <main className="account-page"><h1>Sign in to manage your account.</h1></main>;

  return (
    <main className="account-page">
      <form className="auth-paper paper-drop account-paper" onSubmit={saveProfile}>
        <h1>Your account</h1>
        <p>{user.email} · Address format and domain checked only; mailbox ownership is not confirmed.</p>
        <label htmlFor="account-name">Full name</label>
        <input id="account-name" maxLength={120} value={profile.fullName || ""} onChange={(event) => change("fullName", event.target.value)} />
        <small>Account profile only; not sent to the AI provider.</small>
        <label htmlFor="account-role-type">I am a</label>
        <select id="account-role-type" value={profile.roleType || ""} onChange={(event) => change("roleType", event.target.value)}>
          <option value="">Not provided</option>
          {ROLE_TYPES.map((value) => <option key={value}>{value}</option>)}
        </select>
        <label htmlFor="account-industry">Field or industry <span>(optional)</span></label>
        <input id="account-industry" maxLength={120} value={profile.industry || ""} onChange={(event) => change("industry", event.target.value)} />
        <label htmlFor="account-experience">Experience level</label>
        <select id="account-experience" value={profile.experienceLevel || ""} onChange={(event) => change("experienceLevel", event.target.value)}>
          <option value="">Not provided</option>
          {EXPERIENCE_LEVELS.map((value) => <option key={value}>{value}</option>)}
        </select>
        <label htmlFor="account-target-role">Target role <span>(optional)</span></label>
        <input id="account-target-role" maxLength={120} value={profile.targetRole || ""} onChange={(event) => change("targetRole", event.target.value)} />
        <label htmlFor="account-country">Country <span>(optional)</span></label>
        <input id="account-country" maxLength={80} value={profile.country || ""} onChange={(event) => change("country", event.target.value)} />
        <small>Role type, field, experience level, target role, and country are sent as optional context to tailor resume feedback.</small>
        {message && <p className="auth-message" role="status">{message}</p>}
        <button className="primary-button" type="submit" disabled={busy}>{busy ? "Saving..." : "Save profile"}</button>
        <button className="text-button" type="button" disabled={busy} onClick={clearProfile}>Delete profile details</button>
        <button className="text-button account-delete" type="button" disabled={busy} onClick={deleteAccount}>Delete account and saved reports</button>
      </form>
    </main>
  );
}
