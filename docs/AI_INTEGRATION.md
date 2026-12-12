# AI integration

Official provider documentation rechecked on **2026-12-09**. Model availability, quotas, pricing, and terms can change; verify them again before each production deployment. The app does not choose a model in source code: `AI_PROVIDER` and `AI_MODEL` are deployment configuration.

## Gemini Developer API

Official references:

- [Models](https://ai.google.dev/gemini-api/docs/models)
- [Gemini 3.6 Flash model details and pricing](https://ai.google.dev/gemini-api/docs/models/gemini-3.6-flash)
- [Gemini 3.5 Flash-Lite model details and pricing](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite)
- [Rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)
- [Structured output](https://ai.google.dev/gemini-api/docs/structured-output)
- [Gemini API Additional Terms](https://ai.google.dev/gemini-api/terms)
- [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing)

### Models, limits, and output

- The reviewed model pages list `gemini-3.6-flash` (previous-generation, stable) and `gemini-3.5-flash-lite` (stable). Both document text input/output, structured outputs, a 1,048,576-token input limit and 65,536-token output limit. Their standard free tiers list token input/output at no charge; free access is limited to eligible models and subject to account/project eligibility. These are examples from the documentation, not model names embedded in the application.
- The current rate-limit page describes RPM, input TPM, and RPD (plus model-specific limits). Limits apply per Google Cloud project, vary by model and account tier/status, and are not guaranteed. Active values appear in AI Studio; there is no one fixed free-tier quota that applies to every project.
- For the reviewed pricing, Gemini 3.6 Flash paid standard tokens were listed at $0.75/M input and $3.75/M output through 2026-12-31, increasing to $1.50/M and $7.50/M on 2027-01-01. Gemini 3.5 Flash-Lite paid standard rates were $0.30/M input and $2.50/M output. Recheck before enabling billing; Gemini 4 Carbon/Neon are documented as paid-only, not free-tier choices.
- Gemini structured output accepts a JSON Schema. The application still validates each parsed response locally with Zod; provider-side schema adherence is not treated as a security boundary.

### Data terms and deployment restriction

- On the **unpaid** service, Google says submitted content and generated responses may be used to provide, improve, and develop products and machine-learning technologies; human reviewers may process it; and users must not submit sensitive, confidential, or personal information. Resumes are personal information, and contact redaction does **not** make them non-personal. Never send real resumes to unpaid Gemini.
- On the paid API service, prompts/responses are not used to improve Google's products, but may be logged temporarily for safety, security, and legal requirements; the terms allow transient storage in countries where Google or its agents operate.
- The Additional Terms effective 2026-03-23 say API users must be 18 or older; API clients must not be directed to or likely accessed by under-18s; service use is for professional/business development, not consumer use; and API clients for users in the EEA, Switzerland, or UK must use paid services. The product owner must assess whether this resume service is eligible at all before enabling Gemini. Active Cloud Billing alone is not sufficient.
- Runtime gating requires both `GEMINI_PAID_SERVICE_CONFIRMED=true` and `GEMINI_TERMS_CONFIRMED=true`. These are operator attestations, not automatic checks or legal approval. Leave them false unless the deployment has independently confirmed both paid-service status and eligibility under the current terms.

## GroqCloud

Official references:

- [Supported models](https://console.groq.com/docs/models)
- [GPT OSS 20B details](https://console.groq.com/docs/model/openai/gpt-oss-20b)
- [GPT OSS 120B details](https://console.groq.com/docs/model/openai/gpt-oss-120b)
- [Rate limits](https://console.groq.com/docs/rate-limits)
- [Structured outputs](https://console.groq.com/docs/structured-outputs)
- [Your data in GroqCloud](https://console.groq.com/docs/your-data)

### Models, limits, and output

- The current model list documents `openai/gpt-oss-20b` and `openai/gpt-oss-120b`; both support strict JSON Schema structured output.
- The public rate-limit table lists Developer-plan base limits for those models as 30 RPM, 1,000 RPD, 8,000 TPM, and 200,000 TPD. Groq says limits can vary and directs customers to the organization Limits page for current values.
- The model pages list token prices (20B: $0.17/M input and $0.36/M output; 120B: $0.33/M input and $0.71/M output). The reviewed public docs do not promise that these API calls are free or provide a universal no-cost allowance. Check the current account plan and billing before using it; do not present Groq as guaranteed free.
- Strict JSON Schema is documented for GPT OSS 20B and 120B. The app validates outputs itself and has a repair retry for provider/model deviations.

### Data terms

- Groq says inference customer data is not retained by default. Usage metadata is retained and does not include customer input/output.
- Inputs/outputs may be temporarily logged for platform reliability or abuse investigations for up to 30 days. Groq offers an organization-level Zero Data Retention setting; the docs state enabling it disables features that require retention.
- The reviewed data page says stored customer data is in US GCP buckets. The provider may update these terms; this disclosure is not a promise that Groq never retains data.

## Application behavior

- The provider is selected server-side using `AI_PROVIDER`; model selection uses `AI_MODEL`. API keys remain on the backend.
- `gemini`, `groq`, and `openai` adapters share the same interface. Provider selection never controls the Zod contract or server-side score/anchor checks.
- `GET /api/resumes/ai-info` returns the active provider's display name and whether its key/model are configured, so the UI can name the recipient before consent. `POST /api/resumes/analyze` requires an explicit `consent=true`.
- Gemini analysis is disabled unless the operator sets both `GEMINI_PAID_SERVICE_CONFIRMED=true` and `GEMINI_TERMS_CONFIRMED=true`. These are operator attestations, not automatic billing or compliance verification; do not enable Gemini for unpaid use or before assessing the professional/business, age, audience, and region restrictions above.
- Before sending, the user must consent to the configured provider by name. Email, phone numbers, and street addresses are redacted by default; redaction can be switched off explicitly. This does not guarantee all identifying details are removed.
- Resume and job-description data are delimited and explicitly treated as untrusted input. Instructions inside those blocks must be ignored.
- The backend recomputes the overall score from category scores regardless of the model's `overallScore`. Rewrites are source-anchored, and unsupported numeric claims are dropped before persistence.
- Provider rate limits, outages, timeouts, malformed JSON, and invalid schema output are surfaced as distinct errors. HTTP 429 responses are returned immediately with `Retry-After` when supplied; they are not retried automatically. Transient 5xx failures and timeouts receive bounded backoff retries. Malformed or schema-invalid output receives one repair attempt. Provider calls time out after 60 seconds.
- Extracted resume input is capped at 7,000 characters and job descriptions at 6,000. Groq calls reserve a 7,600-token approximate request-plus-completion budget (400 tokens below the published 8,000-TPM base limit): at most 2,560 completion tokens on the first attempt and 1,536 on repair. A sizing test checks the maximum resume and job-description sizes against the approximate request-token estimator. This is a conservative estimate, not a guarantee under concurrent provider usage or tokenizer differences. Groq GPT-OSS uses JSON Object Mode rather than JSON Schema mode, with the full response schema included in the system instructions. Requests use temperature 0.2 and fixed seed 42; Groq documents seed as best-effort determinism, not a guarantee. The application trims/coerces harmless output variations, strips extras, drops invalid optional marks/rewrites, and still rejects unusable overall assessment, seven categories, or roast levels. Repair requests include only the prior model JSON and safe validation paths/rules under a shorter repair-specific system instruction, not the resume or job description. Request-size and output-token-limit failures are surfaced separately from authentication, model, rate-limit, schema-mismatch, and network failures.
- Analysis and extraction are connected to the report persistence, account/guest quota, claim/history/deletion, and PDF workflows described in [API.md](API.md). The original file is not stored; extracted sections and analysis are stored according to guest/account retention.
- `npm.cmd run ai:check` from `backend/` uses a synthetic, non-personal sample and never saves to PostgreSQL. On success it prints only the Zod-validated result and provider/model identifiers. `npm.cmd run ai:check -- --debug` adds safe failure metadata (status, type/message, approximate input tokens, key-variable presence, finish reason, completion usage, truncation status, and validation paths/rules) but never prints keys, prompts, resume text, or generated JSON.
- A live Groq diagnostic on 2026-12-09 reproduced the provider's 8,000-TPM limit: the provider reported 4,649 tokens already used and 4,262 requested, with a retry delay of about 7 seconds. The API returned `AI_RATE_LIMIT` with a safe reference; it did not include resume text or a key. At that time the prompt was shortened, the Groq completion cap reduced to 2,048, and extracted resume input capped at 7,000 characters; those limits were later superseded by the current limits above after a separate run ended with `finish_reason=length`. A live two-page PDF request on 2026-12-10 then returned HTTP 201 in 5.78 seconds; its locally estimated redacted request size was about 2,516 input tokens. The response passed Zod and was saved with a server-computed score. This verifies that sample request, not every possible long resume or provider load. No credential value or resume text was recorded.
- A separate live consistency run made five Groq analyses each for Alex Sample (1,041 extracted characters) and Jordan Rivera (3,734 characters), with no failures. Scores were 53 on all Alex runs (spread 0) and 80–82 for Jordan (spread 2); all ten responses passed validation. Average pairwise mark overlap was 0.60 for Alex and 0.45 for Jordan, so identical scoring did not guarantee identical annotations. Alex's “Generic Summary” appeared in all five runs, while Jordan's exact top-problem labels repeated less consistently (most repeated labels appeared twice). Request durations were 1.39–1.71 seconds for Alex and 1.55–2.14 seconds for Jordan. These two samples support the score-variance target for this run only; they do not prove stable wording, marks, or behavior for other resumes.
- The earlier Gemini check had a configured key but both Gemini eligibility attestations were false, so it stopped before contacting Google. Only enable those gates after independently confirming paid-service status and current terms eligibility.
