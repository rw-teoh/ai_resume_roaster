# AI Resume Roaster — The Night Desk

A React app and Express API for reviewing PDF/DOCX resumes with a staged editorial-marking experience, explainable AI feedback, optional job matching, saved reports, and PDF export. The visual design follows the approved reference at `docs/design/night-desk-reference.dc.html`.

## What is implemented

- Home, Desk, Reports, Sign in, Register, and Privacy screens; the Desk includes the marked-resume animation and report tabs.
- In-memory PDF/DOCX upload parsing with magic-byte/container validation, a 10 MB limit, a 200-meaningful-character minimum, and section splitting. Original file bytes are not persisted.
- Gemini, Groq, and OpenAI provider adapters; Zod output validation, one repair attempt, mark/rewrite source verification, score recomputation, prompt-injection defenses, and default contact-data redaction.
- PostgreSQL Sequelize migrations; immediate registration and login, HTTP-only cookie sessions and refresh rotation, CSRF checks, account/report deletion, guest identity, daily quotas, 24-hour guest reports, and report claim/history.
- Email addresses are normalized and checked for format and domain mail records (MX, with A-record fallback); common domain typos get a suggestion. The app does not confirm mailbox ownership. Password reset is hidden unless an email provider and app URL are configured.
- Vector-marked PDF reports with embedded fonts.
- Same-origin Vercel API proxy and a local Vite proxy.

## Requirements and getting started

- Node.js 22 or newer and npm.
- Docker Desktop (or a local PostgreSQL 14+ server) for database-backed features.
- A configured AI provider key to submit an analysis.

Follow [docs/TESTING.md](docs/TESTING.md) for copy-ready Windows PowerShell setup commands, database/migration steps, every test/build command, provider configuration, and a manual checklist. For deployment, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Project layout

- `frontend/` — Vite/React application and Vercel proxy function.
- `backend/` — Express API, Sequelize migrations, provider adapters, and Node tests.
- `docs/` — AI provider terms, API/database/deployment details, design notes, and testing guide.

## Verification status

See [docs/AUDIT.md](docs/AUDIT.md) for the item-by-item specification audit and verification evidence. Automated AI analysis tests use a mocked provider; a real provider request remains gated by current key/model, billing, and terms eligibility. Deployment-specific behavior still needs verification in the target Vercel/backend environment.
