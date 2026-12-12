import { AppError } from "./errors.js";

function providerConfiguration(env) {
  const provider = env.EMAIL_PROVIDER || "";
  if (provider === "resend" && env.RESEND_API_KEY && env.EMAIL_FROM) {
    return { provider, apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM };
  }
  if (provider === "brevo" && env.BREVO_API_KEY && env.EMAIL_FROM) {
    return { provider, apiKey: env.BREVO_API_KEY, from: env.EMAIL_FROM };
  }
  throw new AppError(503, "EMAIL_NOT_CONFIGURED", "Password reset is unavailable until email delivery is configured.");
}

export function isEmailConfigured(env = process.env) {
  return (env.EMAIL_PROVIDER === "resend" && Boolean(env.RESEND_API_KEY && env.EMAIL_FROM))
    || (env.EMAIL_PROVIDER === "brevo" && Boolean(env.BREVO_API_KEY && env.EMAIL_FROM));
}

export function isPasswordResetConfigured(env = process.env) {
  if (!isEmailConfigured(env)) return false;
  const appUrl = env.PUBLIC_APP_URL || (env.NODE_ENV === "production" ? "" : "http://localhost:5173");
  try {
    const parsedUrl = new URL(appUrl);
    return ["http:", "https:"].includes(parsedUrl.protocol)
      && (env.NODE_ENV !== "production" || parsedUrl.protocol === "https:");
  } catch {
    return false;
  }
}

export function createPasswordResetUrl(token, env = process.env) {
  const appUrl = env.PUBLIC_APP_URL || (env.NODE_ENV === "production" ? "" : "http://localhost:5173");
  if (!isPasswordResetConfigured(env)) {
    throw new AppError(503, "EMAIL_NOT_CONFIGURED", "Password reset is unavailable until PUBLIC_APP_URL is configured.");
  }
  const resetUrl = new URL("/reset-password", appUrl);
  resetUrl.searchParams.set("token", token);
  return resetUrl.toString();
}

export async function sendPasswordResetEmail({ to, resetUrl }, {
  env = process.env,
  fetchImpl = fetch,
} = {}) {
  const configuration = providerConfiguration(env);
  const subject = "Reset your AI Resume Roaster password";
  const text = `Use this link to reset your password. It expires in 10 minutes:\n${resetUrl}\n\nIf you did not request this, you can ignore this email.`;
  const response = configuration.provider === "resend"
    ? await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${configuration.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from: configuration.from, to: [to], subject, text }),
    })
    : await fetchImpl("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": configuration.apiKey,
        "Content-Type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        sender: { email: configuration.from },
        to: [{ email: to }],
        subject,
        textContent: text,
      }),
    });

  if (!response.ok) {
    throw new AppError(502, "EMAIL_DELIVERY_FAILED", "The password reset email could not be sent. Try again later.");
  }
}
