import { Link, useLocation, useNavigate } from "react-router-dom";
import { useContext, useRef, useState } from "react";
import { AppContext } from "../App.jsx";
import { apiRequest, clearCsrfToken } from "../api.js";

export default function Header() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, setUser, setReport, setClaimToken } = useContext(AppContext);
  const [accountError, setAccountError] = useState("");
  const accountMenu = useRef(null);

  function openAccountSettings() {
    if (accountMenu.current) accountMenu.current.open = false;
    navigate("/account");
  }

  async function logout() {
    try {
      await apiRequest("/api/auth/logout", { method: "POST" });
      clearCsrfToken();
      setUser(null);
      navigate("/");
    } catch (error) {
      console.error("Could not sign out", { code: error?.code || "UNKNOWN" });
    }
  }

  async function deleteAccount() {
    if (!window.confirm("Permanently delete your account, sessions, and saved reports? This cannot be undone.")) return;
    setAccountError("");
    try {
      await apiRequest("/api/auth/account", { method: "DELETE" });
      clearCsrfToken();
      setUser(null);
      setReport(null);
      setClaimToken(null);
      sessionStorage.removeItem("pendingGuestClaim");
      navigate("/");
    } catch (error) {
      setAccountError(error.message || "The account could not be deleted.");
    }
  }

  return (
    <header className="site-header">
      <Link className="wordmark" to="/" aria-label="AI Resume Roaster home">
        AI Resume Roaster
      </Link>
      <nav className="main-nav" aria-label="Main navigation">
        <button type="button" className="nav-link" onClick={() => navigate("/")}>
          New roast
        </button>
        <button type="button" className="nav-link" onClick={() => navigate("/reports")}>
          My reports
        </button>
        {user ? (
          <details className="account-menu" ref={accountMenu}>
            <summary>{user.email}</summary>
            <div className="account-menu-panel" role="group" aria-label="Account actions">
              <span>{user.email}</span>
              <button type="button" onClick={openAccountSettings}>Account settings</button>
              <button type="button" onClick={logout}>Sign out</button>
              <button type="button" onClick={deleteAccount}>Delete account</button>
              {accountError && <p role="alert">{accountError}</p>}
            </div>
          </details>
        ) : (
          <>
            <Link
              className={`nav-signin${location.pathname === "/login" ? " is-current" : ""}`}
              to="/login"
            >
              Sign in
            </Link>
            <Link
              className={`nav-signin${location.pathname === "/register" ? " is-current" : ""}`}
              to="/register"
            >
              Register
            </Link>
          </>
        )}
      </nav>
    </header>
  );
}
