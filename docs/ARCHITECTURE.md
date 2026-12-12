# Architecture

The project has a React/Vite frontend and an Express API backed by PostgreSQL/Sequelize.

- `frontend/src/` contains the routes, design components, upload/report UI, and same-origin API helper.
- `frontend/api/proxy.js` is the Vercel Node function; `frontend/vercel.json` sends `/api/*` to it and routes client-side navigation to the SPA entry point.
- `backend/routes/` exposes upload, analysis, report, and authentication endpoints.
- `backend/src/services/resumeProcessing.js` validates PDF/DOCX containers, extracts text in memory, enforces size/character limits, and splits recognized sections.
- `backend/src/ai/` owns provider adapters, prompt construction, schema validation, repair/retry, contact redaction, mark anchoring, and score recomputation.
- `backend/src/auth/` owns signed access tokens, hashed/rotating opaque refresh tokens, guest identity, and CSRF.
- `backend/src/services/` owns quota reservation, guest retention, and PDF report generation.
- `backend/migrations/` is the only supported source of database schema changes.

## Data flow and boundaries

1. The browser uploads a PDF/DOCX through the same-origin `/api` route. The backend validates and extracts text in memory; original bytes are not persisted.
2. Before analysis, the browser shows the active provider and data-use disclosure and requires explicit consent. Contact data is redacted by default, but redaction is not guaranteed to anonymize a resume.
3. The backend reserves a daily quota/idempotency record, sends section text (and optional job description) to the configured provider, validates the response, recomputes scores, and verifies marks/rewrites against source text.
4. A report, extracted sections, and analysis are persisted. Guest reports are keyed to a signed guest identity and expire after 24 hours; authenticated reports are tied to the account until deleted.
5. The frontend renders the staged red-ink marking sequence and report tabs. A PDF route regenerates a vector-marked downloadable report from saved report data.

AI output is untrusted data: it is schema-validated and never treated as instructions. The user must verify suggested rewrites and add only true information. The AI score is not a hiring decision or employment prediction.

The API's production proxy-secret check ensures `/api/*` can only be accessed via the configured same-origin proxy; `/health` remains publicly readable. Authentication uses HttpOnly SameSite cookies and double-submit CSRF. Registration checks email syntax and domain DNS only; it does not confirm mailbox ownership. Password reset is available only when an email sender and public app URL are configured.

See [API](API.md), [DATABASE](DATABASE.md), [AI integration](AI_INTEGRATION.md), and [deployment](DEPLOYMENT.md) for contracts and operations.
