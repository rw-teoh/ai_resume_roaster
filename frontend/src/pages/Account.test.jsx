import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AppContext } from "../App.jsx";
import { clearCsrfToken } from "../api.js";
import Account from "./Account.jsx";

const originalFetch = globalThis.fetch;
const userProfile = {
  id: "user-1",
  email: "reader@example.test",
  fullName: "Reader Example",
  roleType: "Job seeker",
  industry: "Analytics",
  experienceLevel: "0-2 years",
  targetRole: "Analyst",
  country: "Malaysia",
};

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
  clearCsrfToken();
  vi.restoreAllMocks();
});

it("saves editable profile context", async () => {
  const setUser = vi.fn();
  const requests = [];
  globalThis.fetch = vi.fn(async (url, options = {}) => {
    const path = new URL(url, window.location.origin).pathname;
    requests.push({ path, options });
    if (path === "/api/auth/csrf") {
      return { status: 200, ok: true, async text() { return '{"csrfToken":"csrf-test"}'; } };
    }
    if (path === "/api/auth/me/profile") {
      const body = JSON.parse(options.body);
      return {
        status: 200,
        ok: true,
        async text() { return JSON.stringify({ user: { ...userProfile, ...body } }); },
      };
    }
    return { status: 404, ok: false, async text() { return '{"error":"Not found"}'; } };
  });

  render(
    <MemoryRouter>
      <AppContext.Provider value={{
        user: userProfile,
        setUser,
        authReady: true,
        setReport: vi.fn(),
        setClaimToken: vi.fn(),
      }}>
        <Account />
      </AppContext.Provider>
    </MemoryRouter>,
  );
  const user = userEvent.setup();
  await user.clear(screen.getByLabelText(/Target role/u));
  await user.type(screen.getByLabelText(/Target role/u), "Product analyst");
  await user.click(screen.getByRole("button", { name: "Save profile" }));

  expect(await screen.findByText("Profile saved.")).toBeTruthy();
  const update = requests.find((entry) => entry.path === "/api/auth/me/profile");
  expect(update.options.method).toBe("PATCH");
  expect(JSON.parse(update.options.body)).toMatchObject({
    targetRole: "Product analyst",
    fullName: "Reader Example",
  });
  expect(setUser).toHaveBeenCalledWith(expect.objectContaining({ targetRole: "Product analyst" }));
});

it("requires confirmation before deleting an account", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const setUser = vi.fn();
  globalThis.fetch = vi.fn(async (url) => {
    const path = new URL(url, window.location.origin).pathname;
    if (path === "/api/auth/csrf") {
      return { status: 200, ok: true, async text() { return '{"csrfToken":"csrf-test"}'; } };
    }
    return { status: 404, ok: false, async text() { return '{"error":"Not found"}'; } };
  });
  render(
    <MemoryRouter>
      <AppContext.Provider value={{
        user: userProfile,
        setUser,
        authReady: true,
        setReport: vi.fn(),
        setClaimToken: vi.fn(),
      }}>
        <Account />
      </AppContext.Provider>
    </MemoryRouter>,
  );

  await userEvent.setup().click(screen.getByRole("button", { name: "Delete account and saved reports" }));

  expect(confirm).toHaveBeenCalledWith("Permanently delete your account, sessions, and saved reports? This cannot be undone.");
  expect(globalThis.fetch).not.toHaveBeenCalledWith(
    expect.stringContaining("/api/auth/account"),
    expect.anything(),
  );
  expect(setUser).not.toHaveBeenCalled();
});

it("confirms profile-detail removal and clears only profile fields", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const setUser = vi.fn();
  let submittedProfile;
  globalThis.fetch = vi.fn(async (url, options = {}) => {
    const path = new URL(url, window.location.origin).pathname;
    if (path === "/api/auth/csrf") {
      return { status: 200, ok: true, async text() { return '{"csrfToken":"csrf-test"}'; } };
    }
    if (path === "/api/auth/me/profile") {
      submittedProfile = JSON.parse(options.body);
      return {
        status: 200,
        ok: true,
        async text() { return JSON.stringify({ user: { ...userProfile, ...submittedProfile } }); },
      };
    }
    return { status: 404, ok: false, async text() { return '{"error":"Not found"}'; } };
  });
  render(
    <MemoryRouter>
      <AppContext.Provider value={{
        user: userProfile,
        setUser,
        authReady: true,
        setReport: vi.fn(),
        setClaimToken: vi.fn(),
      }}>
        <Account />
      </AppContext.Provider>
    </MemoryRouter>,
  );

  await userEvent.setup().click(screen.getByRole("button", { name: "Delete profile details" }));

  expect(window.confirm).toHaveBeenCalledWith("Remove your profile details used to tailor feedback?");
  expect(await screen.findByText("Profile details removed.")).toBeTruthy();
  expect(submittedProfile).toEqual({
    fullName: null,
    roleType: null,
    industry: null,
    experienceLevel: null,
    targetRole: null,
    country: null,
  });
  expect(setUser).toHaveBeenCalledWith(expect.objectContaining({
    email: userProfile.email,
    industry: null,
    targetRole: null,
  }));
});
