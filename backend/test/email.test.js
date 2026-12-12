import assert from "node:assert/strict";
import test from "node:test";
import {
  createPasswordResetUrl,
  isEmailConfigured,
  isPasswordResetConfigured,
  sendPasswordResetEmail,
} from "../src/services/email.js";

const resetMessage = {
  to: "reader@example.test",
  resetUrl: "https://app.example.test/reset-password?token=single-use-token",
};

test("password reset is unavailable without a real email provider", async () => {
  const env = { NODE_ENV: "development" };
  assert.equal(isEmailConfigured(env), false);
  assert.equal(isPasswordResetConfigured(env), false);
  await assert.rejects(
    sendPasswordResetEmail(resetMessage, { env }),
    (error) => error.code === "EMAIL_NOT_CONFIGURED",
  );
});

test("Resend and Brevo send password reset links through their configured APIs", async () => {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    return { ok: true };
  };
  const sharedEnv = {
    NODE_ENV: "production",
    PUBLIC_APP_URL: "https://app.example.test",
    EMAIL_FROM: "auth@example.test",
  };
  await sendPasswordResetEmail(resetMessage, {
    env: { ...sharedEnv, EMAIL_PROVIDER: "resend", RESEND_API_KEY: "test-resend-key" },
    fetchImpl,
  });
  await sendPasswordResetEmail(resetMessage, {
    env: { ...sharedEnv, EMAIL_PROVIDER: "brevo", BREVO_API_KEY: "test-brevo-key" },
    fetchImpl,
  });

  assert.equal(requests[0].url, "https://api.resend.com/emails");
  assert.equal(requests[0].options.headers.Authorization, "Bearer test-resend-key");
  assert.equal(JSON.parse(requests[0].options.body).to[0], resetMessage.to);
  assert.match(JSON.parse(requests[0].options.body).text, /single-use-token/u);
  assert.equal(requests[1].url, "https://api.brevo.com/v3/smtp/email");
  assert.equal(requests[1].options.headers["api-key"], "test-brevo-key");
  assert.equal(JSON.parse(requests[1].options.body).to[0].email, resetMessage.to);
  assert.match(JSON.parse(requests[1].options.body).textContent, /single-use-token/u);
});

test("reset links require an HTTPS app URL in production", () => {
  const env = {
    NODE_ENV: "production",
    PUBLIC_APP_URL: "https://app.example.test",
    EMAIL_PROVIDER: "resend",
    RESEND_API_KEY: "test-resend-key",
    EMAIL_FROM: "auth@example.test",
  };
  assert.equal(isPasswordResetConfigured(env), true);
  assert.equal(
    createPasswordResetUrl("a-token", env),
    "https://app.example.test/reset-password?token=a-token",
  );
  assert.equal(isPasswordResetConfigured({ ...env, PUBLIC_APP_URL: "http://app.example.test" }), false);
});

test("provider delivery errors do not expose provider response bodies", async () => {
  await assert.rejects(
    sendPasswordResetEmail(resetMessage, {
      env: {
        NODE_ENV: "production",
        PUBLIC_APP_URL: "https://app.example.test",
        EMAIL_PROVIDER: "resend",
        RESEND_API_KEY: "test-resend-key",
        EMAIL_FROM: "auth@example.test",
      },
      fetchImpl: async () => ({ ok: false, async text() { return "private provider detail"; } }),
    }),
    (error) => error.code === "EMAIL_DELIVERY_FAILED"
      && !error.message.includes("private provider detail"),
  );
});
