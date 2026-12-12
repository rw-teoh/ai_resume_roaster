import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppContext } from "../App.jsx";
import { clearCsrfToken } from "../api.js";
import Header from "./Header.jsx";

const originalConfirm = window.confirm;
const originalFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  window.confirm = originalConfirm;
  globalThis.fetch = originalFetch;
  clearCsrfToken();
  sessionStorage.clear();
});

describe("Header account actions", () => {
  it("closes the account menu when navigating to account settings", async () => {
    render(
      <MemoryRouter>
        <AppContext.Provider value={{
          user: { id: "user-1", email: "reader@example.test" },
          setUser: vi.fn(),
          setReport: vi.fn(),
          setClaimToken: vi.fn(),
        }}>
          <Header />
        </AppContext.Provider>
      </MemoryRouter>,
    );

    fireEvent.click(document.querySelector(".account-menu summary"));
    expect(document.querySelector(".account-menu").open).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Account settings" }));

    expect(document.querySelector(".account-menu").open).toBe(false);
  });

  it("requires confirmation before deleting an account and clears local account state", async () => {
    const requests = [];
    const setUser = vi.fn();
    const setReport = vi.fn();
    const setClaimToken = vi.fn();
    globalThis.fetch = vi.fn(async (url, options = {}) => {
      const path = new URL(url, window.location.origin).pathname;
      requests.push({ path, method: options.method || "GET" });
      if (path === "/api/auth/csrf") {
        return { status: 200, ok: true, async text() { return '{"csrfToken":"csrf-test"}'; } };
      }
      if (path === "/api/auth/account") {
        return { status: 204, ok: true, async text() { return ""; } };
      }
      return { status: 404, ok: false, async text() { return '{"error":"Not found"}'; } };
    });
    window.confirm = vi.fn().mockReturnValue(false);

    render(
      <MemoryRouter>
        <AppContext.Provider value={{
          user: { id: "user-1", email: "reader@example.test" },
          setUser,
          setReport,
          setClaimToken,
        }}>
          <Header />
        </AppContext.Provider>
      </MemoryRouter>,
    );

    fireEvent.click(document.querySelector(".account-menu summary"));
    fireEvent.click(screen.getByRole("button", { name: "Delete account" }));
    expect(window.confirm).toHaveBeenCalledWith(
      "Permanently delete your account, sessions, and saved reports? This cannot be undone.",
    );
    expect(requests.some((entry) => entry.path === "/api/auth/account")).toBe(false);

    window.confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Delete account" }));
    await waitFor(() => expect(setUser).toHaveBeenCalledWith(null));
    expect(requests.some((entry) => entry.path === "/api/auth/account" && entry.method === "DELETE")).toBe(true);
    expect(setReport).toHaveBeenCalledWith(null);
    expect(setClaimToken).toHaveBeenCalledWith(null);
  });
});
