# API

All routes are under `/api`. In production, `/api/*` must arrive through the same-origin proxy, which supplies `x-api-proxy-secret`; direct backend requests receive a not-found response. The Vercel function forwards request bodies, cookies, response cookies, and query parameters. In local development, Vite forwards `/api` to `http://localhost:3001`.

Errors use `{"code":"...","error":"..."}`. Uploads are held in memory only; original file bytes are never stored. Analysis text is sent to the configured provider only after explicit consent.

## Health and provider information

| Method and path | Access | Purpose |
|---|---|---|
| `GET /health` | Public | Backend/database health; reports `database: "connected"`, `"not_configured"`, or `"unavailable"` |
| `GET /api/auth/csrf` | Public | Issues a CSRF cookie and returns its matching token |
| `GET /api/resumes/ai-info` | Public | Active provider name, model/key readiness, paid-service gate, and data-use disclosure; no secrets |
| `GET /api/resumes/quota` | Guest or signed-in | Current daily allowance; establishes guest identity when needed |

## Resume processing and reports

| Method and path | Access | Purpose |
|---|---|---|
| `POST /api/resumes/extract` | Public | Extract PDF/DOCX text only; does not store or send it to an AI provider |
| `POST /api/resumes/analyze` | Guest or signed-in | Requires multipart `file`, `consent=true`, valid CSRF, UUID idempotency key, and available quota; creates a report |
| `GET /api/resumes/history` | Signed-in | Paginated account report summaries (`page`, `pageSize`, maximum 50) |
| `GET /api/resumes/:id` | Owner only | Read a report, its sections, and whether extraction was truncated |
| `GET /api/resumes/:id/report?heat=mild\|medium\|savage` | Owner only | Download a PDF report |
| `POST /api/resumes/:id/claim` | Signed-in | Claim a guest report using its one-time claim token and the same guest identity cookie |
| `DELETE /api/resumes/:id` | Owner only | Delete a report |

`POST /api/resumes/extract` and `/api/resumes/analyze` accept exactly one `file` field, PDF or DOCX, up to 10 MB. Files are checked against their contents (not just filename/MIME); extracted text is limited to 7,000 characters, split into recognized sections, and rejected below 200 meaningful alphanumeric characters. Scanned PDFs without extractable text are rejected; OCR is not provided.

Analysis also accepts optional `jobDescription` (maximum 6,000 characters), `heat` (`Mild`, `Medium`, `Savage`), and `redactPersonalInfo` (defaults to true). Responses include the report, extracted sections, validated analysis, updated quota, and—only for guest reports—a claim token. Text beyond the 7,000-character extraction cap is not sent to the AI; the response and later report reads disclose the truncation, and the PDF includes the same notice. The original, uncapped text remains in process memory only long enough to determine whether an unplaceable mark refers to text beyond the cap; it is not sent to the AI or persisted. The browser stores guest claim tokens in its Recent roasts list so guests can reopen reports during their 24-hour lifetime; signed-in reports remain until explicitly deleted. A lost browser storage entry or guest cookie prevents reopening/claiming that report, which still expires automatically.

Analysis is versioned (`schemaVersion: 1`). The server validates output with Zod, recomputes the weighted overall score/label, and drops marks/rewrites that cannot be anchored to the supplied source. The chosen heat level affects rendered roast copy and PDF presentation; all three heat variants are generated and stored.

The `Idempotency-Key` header (or `idempotencyKey` multipart field) must be a UUID and is scoped to the guest/account identity. Replaying a completed request returns its report without another provider call. An in-progress duplicate receives `409 ANALYSIS_IN_PROGRESS`.

Analysis errors include `AI_CONSENT_REQUIRED`, `AI_NOT_CONFIGURED`, `AI_MODEL_NOT_CONFIGURED`, `AI_GEMINI_PAID_REQUIRED`, `AI_GEMINI_TERMS_REQUIRED`, `AI_INVALID_KEY`, `AI_MODEL_UNAVAILABLE`, `AI_RATE_LIMIT`, `AI_REQUEST_TOO_LARGE`, `AI_SCHEMA_MISMATCH`, `AI_NETWORK_ERROR`, and `AI_MALFORMED_OUTPUT`. User-facing errors identify the likely category without including provider response bodies; malformed model output is described as a truncated reply, schema mismatch, or invalid field. HTTP 429 responses are returned immediately with a retry delay; 5xx failures and timeouts receive bounded backoff, and malformed or schema-invalid output receives one repair attempt.

For local diagnosis only, run `npm.cmd run ai:check -- --debug` in `backend/`. It reports provider/model, HTTP status and provider error type/message when available, an approximate input-token count, and whether the corresponding API-key variable is set. For malformed model output it also reports finish reason, provider token usage, truncation status, and safe validation paths/rules. It never prints the key, prompt, resume text, or generated JSON. A configuration gate failure says that no provider call was made.

## Authentication

| Method and path | Access | Purpose |
|---|---|---|
| `POST /api/auth/register` | Public + CSRF | Validate email format/domain, create an account, and sign in immediately |
| `POST /api/auth/login` | Public + CSRF | Sign in; invalid credentials share one message |
| `POST /api/auth/refresh` | Refresh cookie + CSRF | Rotate the refresh session |
| `POST /api/auth/logout` | CSRF | Revoke refresh session and clear auth cookies |
| `GET /api/auth/me` | Signed-in | Current account |
| `PATCH /api/auth/me/profile` | Signed-in + CSRF | Edit optional profile context used to tailor feedback |
| `POST /api/auth/password-reset` | Public + CSRF | Request a reset link without revealing whether an account exists; requires configured email delivery |
| `POST /api/auth/password-reset/confirm` | Public + CSRF | Set a new password using a valid, single-use reset-link token; revokes sessions |
| `DELETE /api/auth/account` | Signed-in + CSRF | Delete account, reports, and related rows |

Registration requires `fullName`, `email`, `password`, `confirmPassword`, `roleType`, and `experienceLevel`; `industry`, `targetRole`, and `country` are optional. A successful response contains the normalized user and may include `emailSuggestion` for a common domain typo. It creates the session immediately and does not send an email. The account-creation cap is configured with `REGISTRATION_DAILY_CAP_PER_IP` (default `5` per IP per UTC day).

Registration trims and lower-cases email addresses, validates their format, blocks known disposable domains, and checks domain DNS. An MX lookup falls back to an A-record lookup when there is no MX record. A definite nonexistent/no-mail domain is rejected; DNS timeouts and unavailable resolvers allow registration and emit a warning. Common domain typos (for example, `gmial.com`) return a non-blocking `emailSuggestion`. This checks address syntax and domain configuration only; the app does not confirm that the mailbox belongs to the user. Successful registration creates a session immediately.

Registration is limited to five attempts per IP per 15 minutes and five new accounts per IP per UTC day by default; configure the latter with `REGISTRATION_DAILY_CAP_PER_IP`. Login is limited to ten attempts per IP per 15 minutes. Registration counts use a hashed IP and are retained for 48 hours.

Access/refresh cookies are `HttpOnly`, `SameSite=Strict`, and `Secure` in production. Mutating cookie-authenticated requests require the CSRF token returned by `/api/auth/csrf` in `X-CSRF-Token`. Password-reset links are single-use, stored as token hashes, and expire after 10 minutes; successful resets revoke active sessions. Configure `EMAIL_PROVIDER=resend` or `EMAIL_PROVIDER=brevo`, the matching API key, `EMAIL_FROM`, and `PUBLIC_APP_URL` to enable password reset. Without a configured provider, the UI hides “Forgot password”; no email is sent or printed to the backend console. See [EMAIL_SETUP.md](EMAIL_SETUP.md).

## Common errors

| HTTP | Codes / situation |
|---|---|
| 400 | Missing file/consent/idempotency key, invalid input/email, disposable email, definite nonexistent/no-mail domain, invalid heat, invalid JSON, CSRF failure |
| 401 / 403 | Unauthenticated, invalid credentials, expired session, CSRF failure |
| 404 | Unknown or unauthorized report (same response to avoid leaking ownership) |
| 409 | Duplicate email, reused idempotency key, duplicate in-progress request |
| 413 / 415 / 422 | Oversized/unsupported upload, invalid file signature, scanned PDF, unreadable document, text under 200 characters |
| 429 | Analysis burst/daily quota, registration burst/daily account-creation cap, login-attempt, or provider rate limit |
| 500 / 502 / 503 | PDF generation, provider, proxy/backend, database, or configuration failure |

The API is implemented in [backend/routes/resumes.js](../backend/routes/resumes.js) and [backend/routes/auth.js](../backend/routes/auth.js). Provider data terms and configuration constraints are in [AI integration](AI_INTEGRATION.md).
