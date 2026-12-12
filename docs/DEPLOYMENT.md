# Deployment

The supported production shape is a Vercel-hosted frontend, a long-running Node.js backend, and managed PostgreSQL. The backend must support persistent connections for the hourly guest-data cleanup timer; do not deploy it as a short-lived serverless function without moving cleanup to a scheduled job.

## Vercel frontend

1. Import the repository and set the Vercel **Root Directory** to `frontend`.
2. Use the Vite build command `npm run build` and output directory `dist`.
3. Configure these server-side Vercel environment variables for Production (do not prefix them with `VITE_`):
   - `BACKEND_ORIGIN` — HTTPS origin of the deployed backend, with no `/api` path (for example `https://api.example.com`).
   - `API_PROXY_SECRET` — high-entropy secret, at least 32 random bytes.
4. Deploy. `frontend/vercel.json` sends `/api/*` through `frontend/api/proxy.js` and routes browser navigation to the SPA. The proxy forwards request bodies and cookies, returns upstream cookies, and attaches the shared proxy secret.

Generate a secret locally in PowerShell with:

```powershell
node -e "process.stdout.write(require('node:crypto').randomBytes(48).toString('base64url') + '\n')"
```

Set the same `API_PROXY_SECRET` on the backend host. The backend rejects every direct `/api/*` call in production without this secret; keep it private and rotate it if exposed. Secret rotation invalidates active refresh sessions and guest/idempotency hashes.

## Backend and database

Deploy `backend/` as a Node.js 22+ service with `npm ci` and `npm start`. Configure:

- `NODE_ENV=production`
- `PORT` as supplied by the host
- `TRUST_PROXY=1` when a single trusted hosting proxy terminates TLS before the backend; otherwise `0`
- `API_PROXY_SECRET` equal to the Vercel function's secret
- `CORS_ORIGINS` as a comma-separated exact list of deployed frontend origins
- `DATABASE_URL` for managed PostgreSQL and `DATABASE_SSL=true` when required by the host
- Distinct random values for `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `GUEST_COOKIE_SECRET`, `IP_HASH_SECRET`, and `CLAIM_TOKEN_SECRET`
- `AI_PROVIDER`, `AI_MODEL`, and the corresponding provider key
- Explicit daily quota values if the defaults (2 guest, 10 account, 500 global) are not appropriate

Run migrations as a release/deploy step from `backend/` with `npm run db:migrate`; do not run destructive rollback commands against production. The application does not create schema automatically. Verify readiness with `GET /health`, which returns 503 when configured PostgreSQL is unavailable.

The backend's exact `CORS_ORIGINS` should include the production Vercel domain(s). CORS is not a substitute for the proxy secret or CSRF. Set the correct trusted proxy hop count before relying on IP-based quotas, rate limits, secure cookies, or client-address logging.

## AI provider and privacy gate

Keep all AI keys on the backend. Review current provider model availability, account limits, costs, and data terms in [AI_INTEGRATION.md](AI_INTEGRATION.md) before enabling real resume processing. Unpaid Gemini must not receive resume text. Gemini requires both `GEMINI_PAID_SERVICE_CONFIRMED=true` and `GEMINI_TERMS_CONFIRMED=true`; they are operator attestations, not automatic billing/compliance checks. Confirm the app is permitted under the current professional/business-use, age, audience, and regional terms before enabling it. Groq limits and retention options are account-dependent; do not describe it as universally free.

The app requires explicit consent naming the configured provider and redacts common contact fields by default. Redaction does not anonymize the document. Have counsel review the Privacy page and retention/consent requirements for the jurisdictions where the app will operate.

## Verification before public launch

- Run the complete test/build steps in [TESTING.md](TESTING.md).
- Apply migrations to a clean staging PostgreSQL database and test rollback/redeploy procedures.
- Test browser cookies, CSRF, refresh rotation, report ownership, account deletion, guest claim, and 24-hour cleanup on the deployed HTTPS origin.
- Verify direct backend `/api/*` calls are rejected and same-origin Vercel proxy calls work.
- Use a provider key only after confirming model/limit/data terms. An automated mocked-provider test is not a real provider verification.
- Review logs, quotas, backups, incident response, and deletion propagation with the actual hosting/database providers.

No hosted deployment, production migration, real AI request, or deployed-browser cookie flow has been performed as part of this implementation.
