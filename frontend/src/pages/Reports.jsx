import { useContext, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AppContext } from "../App.jsx";
import { apiRequest, downloadReportPdf } from "../api.js";

function cardTilt(id) {
  let hash = 0;
  for (const character of id) hash = (hash * 31 + character.charCodeAt(0)) | 0;
  return `${(Math.abs(hash) % 30 - 15) / 10}deg`;
}

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value));
}

export default function Reports() {
  const { user, authReady, setReport, setHeat, claimNotice } = useContext(AppContext);
  const [page, setPage] = useState(1);
  const [pageData, setPageData] = useState(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    if (!authReady || !user) return () => { active = false; };
    apiRequest(`/api/resumes/history?page=${page}&pageSize=10`)
      .then((result) => {
        if (active) {
          setPageData(result);
          setError("");
        }
      })
      .catch((requestError) => { if (active) setError(requestError.message); });
    return () => { active = false; };
  }, [authReady, page, user]);

  async function openReport(id) {
    setBusyId(id);
    setError("");
    try {
      const report = await apiRequest(`/api/resumes/${id}`);
      setReport(report);
      setHeat(report.heatDefault || "Medium");
      navigate("/desk");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusyId("");
    }
  }

  async function deleteReport(id) {
    if (!window.confirm("Delete this report permanently?")) return;
    setBusyId(id);
    setError("");
    try {
      await apiRequest(`/api/resumes/${id}`, { method: "DELETE" });
      setPageData((current) => current && ({
        ...current,
        reports: current.reports.filter((report) => report.id !== id),
        total: Math.max(0, current.total - 1),
      }));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusyId("");
    }
  }

  async function downloadPdf(report) {
    setBusyId(report.id);
    setError("");
    try {
      await downloadReportPdf(report.id, report.heatDefault || "Medium", report.originalFilename);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusyId("");
    }
  }

  return (
    <main className="reports-page">
      <h1>The filing drawer</h1>
      <p className="reports-intro">
        {user ? "Your saved reports, kept until you choose to delete them." : "Sign in to find your saved reports."}
      </p>
      {claimNotice && <p className="form-status" role="status">{claimNotice}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {!authReady ? (
        <p role="status">Checking your account...</p>
      ) : !user ? (
        <section className="empty-drawer" aria-label="Sign in to view reports">
          <p>Reports are private to your account.</p>
          <Link className="primary-link" to="/login">Sign in</Link>
        </section>
      ) : !pageData ? (
        <p role="status">Opening the filing drawer...</p>
      ) : pageData.reports.length === 0 ? (
        <section className="empty-drawer" aria-label="No saved reports">
          <p>The drawer is empty for now.</p>
          <Link className="primary-link" to="/">Start a new roast</Link>
        </section>
      ) : (
        <>
          <section className="report-grid" aria-label="Saved reports">
            {pageData.reports.map((report) => (
              <article
                className="report-card"
                key={report.id}
                style={{ "--card-tilt": cardTilt(report.id) }}
              >
                <p className="report-filename">{report.originalFilename}</p>
                <time dateTime={report.createdAt}>{formatDate(report.createdAt)}</time>
                <p className="report-score" aria-label={`${report.overallScore} out of 100`}>
                  {report.overallScore}
                </p>
                <div className="report-actions">
                  <button
                    className="report-open"
                    type="button"
                    onClick={() => openReport(report.id)}
                    disabled={busyId === report.id}
                  >
                    Open
                  </button>
                  <button
                    className="report-pdf"
                    type="button"
                    onClick={() => downloadPdf(report)}
                    disabled={busyId === report.id}
                  >
                    PDF
                  </button>
                  <button
                    className="report-delete"
                    type="button"
                    onClick={() => deleteReport(report.id)}
                    disabled={busyId === report.id}
                  >
                    Delete
                  </button>
                </div>
              </article>
            ))}
          </section>
          {pageData.total > pageData.pageSize && (
            <nav className="report-pagination" aria-label="Report pages">
              <button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1}>
                Previous
              </button>
              <span>Page {page} of {Math.ceil(pageData.total / pageData.pageSize)}</span>
              <button
                type="button"
                onClick={() => setPage((value) => value + 1)}
                disabled={page >= Math.ceil(pageData.total / pageData.pageSize)}
              >
                Next
              </button>
            </nav>
          )}
        </>
      )}
    </main>
  );
}
