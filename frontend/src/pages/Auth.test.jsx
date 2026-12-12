import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AppContext } from "../App.jsx";
import { clearCsrfToken } from "../api.js";
import Auth from "./Auth.jsx";

const originalFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
  clearCsrfToken();
  sessionStorage.clear();
  localStorage.clear();
});

it("claims the saved guest report after sign-in", async () => {
  const reportId = "5edb02ac-7c19-48e1-a34f-54d40a8d40dc";
  const claimToken = "a-guest-claim-token-that-is-long-enough";
  const setUser = vi.fn();
  const setClaimToken = vi.fn();
  const requests = [];
  localStorage.setItem("recentGuestRoasts", JSON.stringify([{
    reportId,
    claimToken,
    originalFilename: "resume.pdf",
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  }]));
  globalThis.fetch = vi.fn(async (url, options = {}) => {
    const path = new URL(url, window.location.origin).pathname;
    requests.push({ path, method: options.method || "GET", body: options.body });
    if (path === "/api/auth/csrf") {
      return { status: 200, ok: true, async text() { return '{"csrfToken":"csrf-test"}'; } };
    }
    if (path === "/api/auth/login") {
      return {
        status: 200,
        ok: true,
        async text() { return JSON.stringify({ user: { id: "user-1", email: "reader@example.test" } }); },
      };
    }
    if (path === `/api/resumes/${reportId}/claim`) {
      return { status: 200, ok: true, async text() { return JSON.stringify({ claimed: true, id: reportId }); } };
    }
    return { status: 404, ok: false, async text() { return '{"error":"Not found"}'; } };
  });

  render(
    <MemoryRouter initialEntries={["/login"]}>
      <AppContext.Provider value={{
        setUser,
        setClaimToken,
        setClaimNotice: vi.fn(),
      }}>
        <Routes>
          <Route path="/login" element={<Auth mode="login" />} />
          <Route path="/reports" element={<p>Reports destination</p>} />
        </Routes>
      </AppContext.Provider>
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  expect(screen.queryByRole("link", { name: /password reset|forgot password/i })).toBeNull();
  expect(screen.getByText(/Password reset is unavailable until email delivery is configured/u)).toBeTruthy();
  await user.type(screen.getByLabelText("Email"), "reader@example.test");
  await user.type(screen.getByLabelText("Password"), "A-strong-password-77");
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

  expect(await screen.findByText("Reports destination")).toBeTruthy();
  expect(setUser).toHaveBeenCalledWith({ id: "user-1", email: "reader@example.test" });
  expect(setClaimToken).toHaveBeenCalledWith(null);
  expect(localStorage.getItem("recentGuestRoasts")).toBeNull();
  const claimRequest = requests.find((entry) => entry.path.endsWith("/claim"));
  expect(claimRequest.method).toBe("POST");
  expect(JSON.parse(claimRequest.body)).toEqual({ claimToken });
});

it("collects the required About you fields and labels optional profile data", async () => {
  render(
    <MemoryRouter initialEntries={["/register"]}>
      <AppContext.Provider value={{
        setUser: vi.fn(),
        setClaimToken: vi.fn(),
        setClaimNotice: vi.fn(),
      }}>
        <Routes>
          <Route path="/register" element={<Auth mode="register" />} />
        </Routes>
      </AppContext.Provider>
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Full name"), "Reader Example");
  await user.type(screen.getByLabelText("Email"), "reader@example.test");
  await user.type(screen.getByLabelText("Password"), "A-strong-password-77");
  await user.type(screen.getByLabelText("Confirm password"), "A-strong-password-77");
  await user.click(screen.getByRole("button", { name: "Continue to About you" }));

  expect(screen.getByRole("heading", { name: "About you" })).toBeTruthy();
  expect(screen.getByLabelText("I am a")).toBeTruthy();
  expect(screen.getByLabelText(/Experience level/u)).toBeTruthy();
  expect(screen.getByLabelText(/Field or industry \(optional\)/u)).toBeTruthy();
  expect(screen.getByLabelText(/Target role \(optional\)/u)).toBeTruthy();
  expect(screen.getByLabelText(/Country \(optional\)/u)).toBeTruthy();
  expect(screen.getByText(/profile context is sent with a resume analysis/u)).toBeTruthy();
});

it("offers domain typo suggestions without blocking a registration", async () => {
  const setUser = vi.fn();
  const requests = [];
  globalThis.fetch = vi.fn(async (url, options = {}) => {
    const path = new URL(url, window.location.origin).pathname;
    requests.push({ path, method: options.method || "GET", body: options.body });
    if (path === "/api/auth/csrf") {
      return { status: 200, ok: true, async text() { return '{"csrfToken":"csrf-test"}'; } };
    }
    if (path === "/api/auth/register") {
      return {
        status: 201,
        ok: true,
        async text() { return JSON.stringify({ user: { id: "new-user", email: "reader@gmail.com" } }); },
      };
    }
    return { status: 404, ok: false, async text() { return '{"error":"Not found"}'; } };
  });
  render(
    <MemoryRouter initialEntries={["/register"]}>
      <AppContext.Provider value={{
        setUser,
        setClaimToken: vi.fn(),
        setClaimNotice: vi.fn(),
      }}>
        <Routes>
          <Route path="/register" element={<Auth mode="register" />} />
          <Route path="/reports" element={<p>Reports destination</p>} />
        </Routes>
      </AppContext.Provider>
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Full name"), "Reader Example");
  await user.type(screen.getByLabelText("Email"), "reader@gmial.com");
  expect(screen.getByRole("status").textContent).toMatch(/Did you mean reader@gmail.com/u);
  await user.type(screen.getByLabelText("Password"), "A-strong-password-77");
  await user.type(screen.getByLabelText("Confirm password"), "A-strong-password-77");
  await user.click(screen.getByRole("button", { name: "Use suggested address" }));
  expect(screen.getByLabelText("Email").value).toBe("reader@gmail.com");
  await user.click(screen.getByRole("button", { name: "Continue to About you" }));
  await user.selectOptions(screen.getByLabelText("I am a"), "Job seeker");
  await user.selectOptions(screen.getByLabelText("Experience level"), "0-2 years");
  await user.click(screen.getByRole("button", { name: "Create account and sign in" }));

  expect(await screen.findByText("Reports destination")).toBeTruthy();
  expect(setUser).toHaveBeenCalledWith({ id: "new-user", email: "reader@gmail.com" });
  expect(requests.some((entry) => entry.path === "/api/auth/verify-email")).toBe(false);
  expect(requests.some((entry) => entry.path === "/api/auth/register")).toBe(true);
});

it("shows Forgot password only when a configured email provider is available", async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const path = new URL(url, window.location.origin).pathname;
    const body = path === "/api/auth/capabilities"
      ? { passwordResetAvailable: true }
      : { csrfToken: "csrf-test" };
    return { status: 200, ok: true, async text() { return JSON.stringify(body); } };
  });
  render(
    <MemoryRouter initialEntries={["/login"]}>
      <AppContext.Provider value={{ setUser: vi.fn(), setClaimToken: vi.fn(), setClaimNotice: vi.fn() }}>
        <Routes><Route path="/login" element={<Auth mode="login" />} /></Routes>
      </AppContext.Provider>
    </MemoryRouter>,
  );

  expect(await screen.findByRole("button", { name: "Forgot password?" })).toBeTruthy();
});
