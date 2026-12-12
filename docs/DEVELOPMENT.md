# Development

This repository contains two independent npm projects: `frontend/` and `backend/`. Node.js 22+ is required. Install each project from its own directory with `npm.cmd ci`.

## Run locally

1. Configure `backend/.env` using `backend/.env.example`; for database-backed features, set up PostgreSQL and run migrations.
2. In one PowerShell terminal, run the API from `backend/` with `npm.cmd run dev`.
3. In another terminal, run Vite from `frontend/` with `npm.cmd run dev -- --host 127.0.0.1`.
4. Open `http://127.0.0.1:5173`. Vite proxies `/api/*` to `http://localhost:3001`.

Upload analysis requires a database, provider key/model, configured secrets, and explicit user consent. Gemini additionally requires the operator's paid-service attestation; do not enable unpaid Gemini for resume data. See [AI integration](AI_INTEGRATION.md).

For exact setup/migration/test commands, provider setup, and the manual test checklist, follow [TESTING.md](TESTING.md). See [API.md](API.md), [DATABASE.md](DATABASE.md), and [DEPLOYMENT.md](DEPLOYMENT.md) for implementation details.
