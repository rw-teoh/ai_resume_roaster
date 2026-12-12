# Testing and local setup

Commands below use Windows PowerShell. They assume the project is at `C:\Users\user\Desktop\AI Resume roaster`, Node.js 22+, npm, and Docker Desktop. If your checkout is elsewhere, change the first `Set-Location` path.

## 1. Install dependencies

```powershell
Set-Location 'C:\Users\user\Desktop\AI Resume roaster\backend'
npm.cmd ci

Set-Location 'C:\Users\user\Desktop\AI Resume roaster\frontend'
npm.cmd ci
```

## 2. Start local PostgreSQL

Start Docker Desktop, then create the local PostgreSQL 16 container:

```powershell
docker run --name resume-roaster-postgres-local `
  -e POSTGRES_USER=roaster `
  -e POSTGRES_PASSWORD=roaster_dev_password `
  -e POSTGRES_DB=resume_roaster `
  -p 127.0.0.1:55432:5432 `
  -d postgres:16
```

If that named container already exists, start it instead:

```powershell
docker start resume-roaster-postgres-local
```

Wait until it accepts connections:

```powershell
for ($attempt = 0; $attempt -lt 30; $attempt++) {
  docker exec resume-roaster-postgres-local pg_isready -U roaster -d resume_roaster
  if ($LASTEXITCODE -eq 0) { break }
  Start-Sleep -Seconds 2
}
if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL did not become ready.' }
```

## 3. Configure backend and migrate

Create the backend environment file:

```powershell
Set-Location 'C:\Users\user\Desktop\AI Resume roaster\backend'
Copy-Item .env.example .env
```

Edit `backend/.env` and set at least:

```dotenv
NODE_ENV=development
DATABASE_URL=postgresql://roaster:roaster_dev_password@localhost:55432/resume_roaster
DATABASE_SSL=false
JWT_ACCESS_SECRET=<unique random value, at least 32 bytes>
JWT_REFRESH_SECRET=<different unique random value, at least 32 bytes>
GUEST_COOKIE_SECRET=<unique random value, at least 32 bytes>
IP_HASH_SECRET=<unique random value, at least 32 bytes>
CLAIM_TOKEN_SECRET=<unique random value, at least 32 bytes>
```

Generate each random value (run the command again for each secret):

```powershell
node -e "process.stdout.write(require('node:crypto').randomBytes(48).toString('base64url') + '\n')"
```

Do not use the example placeholder secrets in a shared or production environment. Leave `API_PROXY_SECRET` blank for local development; production requires the shared proxy secret described in [DEPLOYMENT.md](DEPLOYMENT.md).

Run the migrations and confirm their status:

```powershell
Set-Location 'C:\Users\user\Desktop\AI Resume roaster\backend'
npm.cmd run db:migrate
npm.cmd run db:migrate:status
```

To undo only the newest migration in this local database:

```powershell
npm.cmd run db:migrate:undo
```

## 4. Run automated checks

Backend unit and mocked-flow tests (Node's built-in test runner; includes upload/extraction, AI validation with mocks, email-domain validation, password-reset links, auth/rate-limit flows, fake-database auth/quota/report flows, PDF generation, and Vercel proxy tests):

```powershell
Set-Location 'C:\Users\user\Desktop\AI Resume roaster\backend'
npm.cmd test
```

The PDF suite checks embedded fonts, marked-up text/vector ink, sensible page count, nonblank pages, page margins, and overlapping text boxes. `Account.test.jsx` covers profile editing/removal and account-delete confirmation; the PostgreSQL integration test below checks profile persistence and account/session deletion against the database.

For the full suite including the real PostgreSQL flow, point the integration test at the dedicated, migrated database:

```powershell
Set-Location 'C:\Users\user\Desktop\AI Resume roaster\backend'
$env:DATABASE_URL='postgresql://roaster:roaster_dev_password@localhost:55432/resume_roaster'
$env:TEST_DATABASE_URL=$env:DATABASE_URL
npm.cmd run db:migrate
npm.cmd test
```

Or run only the PostgreSQL integration test after migrations:

```powershell
$env:TEST_DATABASE_URL=$env:DATABASE_URL
npm.cmd run test:postgres
```

The PostgreSQL test creates and removes uniquely named account/report rows; run it only against a disposable test database, not production. Without `TEST_DATABASE_URL`, the full backend suite skips that one test.

Frontend production build:

```powershell
Set-Location 'C:\Users\user\Desktop\AI Resume roaster\frontend'
npm.cmd test
npm.cmd run build
```

The frontend tests exercise consent-gated upload, idempotent retry, the Recent roasts browser list and claim flow, reduced-motion/tab keyboard behavior, and axe checks on the routes. The axe checks in jsdom cannot calculate rendered color contrast. Earlier browser captures are retained under `docs/design/visual-comparison/`; verify current visual behavior in a real browser after UI changes. The production build is a compile/bundle check, not a complete UI behavior or accessibility test. The backend has fake-model unit tests and a separate real-PostgreSQL integration test. Automated AI analysis tests use a mock provider.

## 5. Run the app locally

Use two PowerShell terminals.

Terminal 1 — backend:

```powershell
Set-Location 'C:\Users\user\Desktop\AI Resume roaster\backend'
npm.cmd run dev
```

Terminal 2 — frontend:

```powershell
Set-Location 'C:\Users\user\Desktop\AI Resume roaster\frontend'
npm.cmd run dev -- --host 127.0.0.1
```

Open `http://127.0.0.1:5173`. Vite forwards `/api/*` to `http://localhost:3001`. Check the API/database health:

```powershell
Invoke-RestMethod http://localhost:3001/health
```

## 6. Try an analysis with a real AI key

First review [AI_INTEGRATION.md](AI_INTEGRATION.md) and the provider's current model, account limits, costs, and data terms. Use a resume you are authorized to submit; provider calls may be billable and send extracted resume text to that provider.

In `backend/.env`, set `AI_PROVIDER` to `groq`, `openai`, or `gemini`, set `AI_MODEL` to a currently available model for that provider, and set only its matching backend key (`GROQ_API_KEY`, `OPENAI_API_KEY`, or `GEMINI_API_KEY`). Never put a provider key in frontend variables or source control. Restart the backend after editing `.env`.

**Gemini restriction:** do not submit resume data to unpaid Gemini. Set `GEMINI_PAID_SERVICE_CONFIRMED=true` and `GEMINI_TERMS_CONFIRMED=true` only after confirming active paid-service status and that the app's professional/business use, audience, age, and region comply with current terms. These are manual attestations, not billing or legal verification.

Open the app, confirm that the provider name and data-use disclosure are shown, choose a PDF/DOCX with at least 200 meaningful extracted characters, review the redaction option/job description, and explicitly check the consent box before submitting. To exercise a configured provider directly with a synthetic sample (without saving it to PostgreSQL), set the provider/model/key in `backend/.env`, satisfy any provider-specific eligibility gates, then run:

```powershell
Set-Location 'C:\Users\user\Desktop\AI Resume roaster\backend'
npm.cmd run ai:check
```

The command prints the validated analysis JSON for a synthetic resume and never prints credentials. It is not part of the automated test suite.

For a safe failure diagnosis, use:

```powershell
Set-Location 'C:\Users\user\Desktop\AI Resume roaster\backend'
npm.cmd run ai:check -- --debug
```

Debug output includes the configured provider/model, provider HTTP status and error type/message when available, approximate request tokens, and a boolean indicating whether the corresponding key variable is set. It does not print the key, prompt, or resume text. HTTP 200 with locally invalid output is distinguished from a provider HTTP error.

## 7. Manual test checklist

- [ ] Home shows the current provider name/disclosure, quota, required consent, optional contact redaction, and optional job-description field.
- [ ] Try an unsupported file, a file over 10 MB, an empty/corrupt document, a scanned PDF, and a document with fewer than 200 meaningful characters; verify each gives a clear error.
- [ ] Upload a valid PDF and DOCX; confirm the original file is not retained and extracted text is sectioned.
- [ ] Submit without consent and confirm no analysis starts; then consent and submit with a provider configured.
- [ ] Force a temporary provider failure or rate limit; confirm the error code and reference ID are shown, the retry countdown is honored, Retry resubmits the same upload, and the failed attempt does not consume daily quota.
- [ ] During analysis, observe the staged desk status/marking sequence; try Skip, Replay, and each heat level.
- [ ] Inspect Fixes, Rewrites, Job match, and Scores. Confirm rewrites are not presented as verified facts and score is clearly described as non-predictive.
- [ ] Download the PDF and open it; check the selected heat level, markups, text, and filename.
- [ ] As a guest, reload the report in the same browser session, try another browser/session (it should not expose the report), and verify the 24-hour expiry notice.
- [ ] Register/sign in, claim the guest report, refresh the session, sign out, sign in again, and confirm the claimed report appears in Reports.
- [ ] Register with full name, email, password, and profile fields. Confirm Register → About you → signed in immediately, with no email/OTP step. Test malformed email, disposable-domain rejection, nonexistent domain, typo suggestion, and DNS timeout behavior.
- [ ] If an email provider is configured, request a password-reset link, confirm the new password works and old sessions are revoked, then edit and clear profile details in Account. Without a provider, confirm Forgot password is hidden.
- [ ] Open saved reports and history after reaching the roast quota; upload the same resume/job description again and confirm it opens the saved report unless Roast again is explicitly selected.
- [ ] Confirm one account cannot read/delete another account's report. Delete a report and then delete the account; verify the data and session no longer appear.
- [ ] Download the PDF for Alex, Jordan, and a long resume; inspect every rendered page for visible source-anchored marks, margin notes, clipping, overlap, and blank pages.
- [ ] Exercise the daily guest/account/global quota behavior in staging, not by making unnecessary paid calls.
- [ ] Use keyboard-only navigation, check focus visibility and form labels/errors, and inspect narrow/mobile and 1440 × 900 layouts against `docs/design/night-desk-reference.dc.html`.
- [ ] Verify Privacy accurately reflects the selected AI provider, redaction limits, storage, guest/account retention, and deletion behavior.
- [ ] Configure a supported email provider using [EMAIL_SETUP.md](EMAIL_SETUP.md), then verify password-reset delivery. Registration does not send email or confirm mailbox ownership.

The checklist is not a record that these manual checks have passed. Record outcomes against the actual local/staging environment before release.

The supplied `.dc.html` reference uses design-canvas tags and unresolved `{{...}}` bindings; `node scripts/render-prototype.mjs all` renders static Home, marking, results, and Reports pages under `docs/design/rendered-reference/`. It removes event handlers and resolves all state placeholders. The reviewed 1440 × 900 captures are stored under `docs/design/visual-comparison/`; app marking/results and Reports used a mocked API response, not a real provider or database report. The app screenshots and prototype screenshots should be compared as pairs. Re-run the converter when the reference changes. See [DESIGN.md](DESIGN.md) and [AUDIT.md](AUDIT.md) for current differences.

The 2026-12-09 audit run additionally applied all migrations to a fresh PostgreSQL database and ran the complete backend suite with `TEST_DATABASE_URL` set. On 2026-12-12, the backend suite passed 86 tests with the PostgreSQL test skipped when no test URL was set; the PostgreSQL integration test then passed separately against the configured database. The frontend suite passed 40 tests, both linters passed, and the Vite production build passed. Real-browser axe-core WCAG 2.1 A/AA checks found zero violations on Home, Privacy, Sign in, Registration, and About you. A generated four-page report using extracted Jordan sample text and mocked AI analysis was rendered in Chrome; all pages were inspected, and the marks, notes, pagination, and report text were visible without blank pages or apparent clipping/overlap. The app desk was also inspected at desktop and phone widths; the phone layout had no horizontal overflow. These are local verification results, not a deployed-environment test. There is no separate backend compilation step: the backend runs as Node.js ESM source.

## 8. Latest browser verification

On 2026-12-12, the auth routing, header stacking, and account-form layout were checked in Chrome. The earlier Register route bug was reproduced and fixed by giving the `/login` and `/register` route elements distinct keys. The revised email-validation and immediate-registration flow was then exercised in Chrome against the running local app and PostgreSQL.

Verified in the browser against the local backend:

- Opened `/register` directly; the form rendered. Submitted the account fields, continued to About you, and submitted the profile. The app landed on Reports signed in immediately; no verification-code screen or email step appeared.
- Signed out, signed in again with the created account, and opened Reports. The empty-history state rendered. Opened Manage account, confirmed the UI says mailbox ownership is not confirmed, and used the delete-account confirmation. A subsequent login with those credentials returned “Invalid email or password.”
- At 1440px, 1024px, and 390px, clicked the visible header navigation controls with the transformed sticky note behind them. At 1440px the account menu and sticky note physically overlapped; the menu buttons' hit targets remained the menu buttons. At 1024px and 390px they did not overlap.
- The previous responsive layout check covered Sign in, Register, About you, and Manage account at all three widths; the retired verification-code screen is not part of the current flow.

Earlier screenshots are in [browser-verification/](browser-verification/): `home-header-{1440,1024,390}.png`, `home-account-menu-1440.png`, and Sign in, Register, About you, retired verification-code, and Manage account captures. The verification-code captures are historical and do not represent current behavior. No fresh responsive screenshot set was captured for this email-validation change. The Chrome run used a synthetic account and real PostgreSQL, but did not send email or call an AI provider. The standalone 1440px stacking check measured header/page/menu z-indexes of 30/10/20 and verified menu hit targets.

The route regression is covered by `frontend/src/App.test.jsx`; immediate registration and email validation are covered by `backend/test/authRoutes.test.js` and `frontend/src/pages/Auth.test.jsx`, and menu-close behavior by `frontend/src/components/Header.test.jsx`. No uncaught browser page error was observed. The browser console showed expected unauthenticated 401 session checks and aborted requests during navigation after sign-out/deletion. Real provider email delivery, reset-link inbox use, Safari, and deployed authentication remain untested.
