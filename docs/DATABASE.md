# Database

PostgreSQL is the application database. Schema changes use Sequelize migrations; the application does not call `sequelize.sync()`.

## Tables

- `Users` — normalized email, bcrypt password hash, profile context, and optional hashed password-reset-link token/expiry. There is no email-verification state.
- `Sessions` — hashed opaque refresh token, expiry/revocation time, and user relation.
- `ResumeAnalyses` — account/guest owner, filename, sections, structured analysis, score, whether extracted text was truncated, provider/model, job-description indicator, claim-token hash, and guest expiry.
- `UsageEvents` — daily quota accounting by account/guest/IP/global scope.
- `AnalysisRequests` — idempotency reservation/completion state and expiry.
- `RegistrationEvents` — hashed client IP and creation time, used for the configurable daily account-creation cap; events are purged after 48 hours.

Migration `202612120004-remove-email-verification-and-add-registration-cap` marks all pre-existing accounts as valid before dropping the old verification and OTP columns. It adds password-reset-link fields and `RegistrationEvents`; current accounts do not have a verified/unverified state. Email syntax and DNS domain configuration are checked at registration, but mailbox ownership is not confirmed.

Foreign-key cascades remove account-owned reports and sessions when an account is deleted. Guest report content and associated idempotency records are removed after 24 hours by the backend's startup/hourly retention cleanup. Quota usage records are retained for daily accounting and age-based cleanup. The original uploaded file is never persisted. The `extractionTruncated` flag and `extractionCharacterLimit` value let report reads and PDFs disclose when only the first 7,000 extracted characters were analyzed; they store no uncapped resume text.

## Local PostgreSQL with Docker Desktop

From PowerShell:

```powershell
docker run --name resume-roaster-postgres-local `
  -e POSTGRES_USER=roaster `
  -e POSTGRES_PASSWORD=roaster_dev_password `
  -e POSTGRES_DB=resume_roaster `
  -p 127.0.0.1:55432:5432 `
  -d postgres:16
```

Configure `backend/.env`:

```dotenv
DATABASE_URL=postgresql://roaster:roaster_dev_password@localhost:55432/resume_roaster
DATABASE_SSL=false
```

Run migrations from the backend directory:

```powershell
npm.cmd run db:migrate
npm.cmd run db:migrate:status
npm.cmd run db:migrate:undo
```

`db:migrate:undo` rolls back only the latest migration. To discard this local container database, stop and remove only the named `resume-roaster-postgres-local` container, then start it again. Do not do this to a database with data to keep.

The migration unit tests use a fake query interface for fast DDL checks. The separate `test:postgres` suite runs against a real migrated PostgreSQL database and exercises the report, quota, claim, PDF authorization, and account-isolation paths. See [TESTING.md](TESTING.md) for the exact commands.
