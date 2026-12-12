import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppContext } from "../App.jsx";
import Privacy from "./Privacy.jsx";

const originalFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

it("shows the configured provider disclosure and explains address checks and reset-provider requirements", async () => {
  globalThis.fetch = vi.fn(async () => ({
    status: 200,
    ok: true,
    async text() {
      return JSON.stringify({
        providerName: "GroqCloud",
        disclosure: "Provider retention disclosure.",
      });
    },
  }));
  render(
    <MemoryRouter>
      <AppContext.Provider value={{ user: null, setUser: vi.fn() }}>
        <Privacy />
      </AppContext.Provider>
    </MemoryRouter>,
  );

  expect(await screen.findByText(/Current provider disclosure:/u)).toBeTruthy();
  expect(screen.getByText(/Provider retention disclosure/u)).toBeTruthy();
  expect(screen.getByText(/does not contact an SMTP server or confirm that the address belongs to you/u)).toBeTruthy();
  expect(screen.getByText(/Password reset is available only when a real email provider is configured/u)).toBeTruthy();
});
