import axe from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppContext } from "../App.jsx";
import Home from "./Home.jsx";
import Desk from "./Desk.jsx";
import Reports from "./Reports.jsx";
import Auth from "./Auth.jsx";
import Privacy from "./Privacy.jsx";

const context = {
  file: null,
  setFile: vi.fn(),
  heat: "Medium",
  setHeat: vi.fn(),
  jobDescription: "",
  setJobDescription: vi.fn(),
  user: null,
  setUser: vi.fn(),
  authReady: true,
  report: null,
  setReport: vi.fn(),
  setClaimToken: vi.fn(),
  setClaimNotice: vi.fn(),
  claimNotice: "",
};

const routes = [
  ["Home", <Home />],
  ["Desk", <Desk />],
  ["Reports", <Reports />],
  ["Sign in", <Auth mode="login" />],
  ["Register", <Auth mode="register" />],
  ["Privacy", <Privacy />],
];

afterEach(() => cleanup());

describe("route accessibility", () => {
  it.each(routes)("has no automated WCAG A/AA violations on %s", async (_name, page) => {
    globalThis.fetch = vi.fn(async () => ({
      status: 200,
      ok: true,
      async text() {
        return JSON.stringify({
          providerName: "GroqCloud",
          configured: false,
          disclosure: "Provider information is shown before consent.",
          remaining: 0,
          limit: 2,
        });
      },
    }));
    const { container } = render(
      <MemoryRouter>
        <AppContext.Provider value={context}>{page}</AppContext.Provider>
      </MemoryRouter>,
    );
    const results = await axe.run(container, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] },
      // jsdom has no layout/canvas implementation for reliable contrast calculations.
      rules: { "color-contrast": { enabled: false } },
    });
    expect(results.violations.map(({ id, help }) => `${id}: ${help}`)).toEqual([]);
  });
});
