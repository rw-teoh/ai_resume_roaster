// Smoke test for a deployed AI Resume Roaster site. Run: node smoke-test.mjs [site-url]
// Read-only: no accounts are created and no resumes are analysed.
const SITE = (process.argv[2] || "https://ai-resume-roaster-black-one.vercel.app").replace(/\/+$/, "");
let failures = 0;

function report(ok, name, detail = "") {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  -> " + detail : ""}`);
}

async function get(path, extra = {}) {
  const r = await fetch(SITE + path, { headers: { "accept-encoding": "gzip, deflate, br", ...extra }, redirect: "manual" });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { r, text, json };
}

function cookieHeader(r) {
  const list = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
  return list.map((c) => c.split(";")[0]).join("; ");
}

try {
  // 1. The website itself
  const home = await get("/");
  report(home.r.status === 200 && /<div id="root"/i.test(home.text), "Website page loads", `status ${home.r.status}`);

  // 2. Public API endpoints through the Vercel proxy
  const quota = await get("/api/resumes/quota");
  report(quota.r.status === 200 && quota.json && "limit" in quota.json, "GET /api/resumes/quota",
    quota.json ? `remaining ${quota.json.remaining} of ${quota.json.limit}` : `status ${quota.r.status}: ${quota.text.slice(0, 120)}`);

  const info = await get("/api/resumes/ai-info");
  report(info.r.status === 200 && info.json, "GET /api/resumes/ai-info",
    info.json ? "ok" : `status ${info.r.status}: ${info.text.slice(0, 120)}`);

  const me = await get("/api/auth/me");
  report(me.r.status === 401, "GET /api/auth/me (401 when signed out is expected)", `status ${me.r.status}`);

  // 3. CSRF token, then a login attempt with a fake account (this is what failed before: "Origin is not allowed")
  const csrf = await get("/api/auth/csrf");
  const token = csrf.json && csrf.json.csrfToken;
  report(csrf.r.status === 200 && !!token, "GET /api/auth/csrf", token ? "token received" : `status ${csrf.r.status}: ${csrf.text.slice(0, 120)}`);

  if (token) {
    const r = await fetch(SITE + "/api/auth/login", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: SITE,
        "x-csrf-token": token,
        cookie: cookieHeader(csrf.r),
        "accept-encoding": "gzip, deflate, br",
      },
      body: JSON.stringify({ email: "smoke-test-does-not-exist@example.com", password: "Not-a-real-password-123" }),
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    const msg = json && (json.error || json.message || json.code) || text.slice(0, 120);
    const looksRight = r.status === 401 || r.status === 400 || r.status === 429;
    report(looksRight, "POST /api/auth/login with a fake account (expect 'Invalid email or password', not a server error)",
      `status ${r.status}: ${msg}`);
    if (r.status >= 500) {
      console.log("      A 500 here usually means the backend rejected the origin (check CORS_ORIGINS on Render) or crashed. Check Render's Logs for the Reference ID.");
    }
  }
} catch (error) {
  failures += 1;
  console.log("FAIL  Test crashed:", error.cause && error.cause.code || error.message);
}

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed. Send me this output.`);
process.exitCode = failures === 0 ? 0 : 1;