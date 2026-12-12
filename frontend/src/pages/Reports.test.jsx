import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppContext } from "../App.jsx";
import Reports from "./Reports.jsx";

const originalFetch = globalThis.fetch;
const originalConfirm = window.confirm;

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
  window.confirm = originalConfirm;
});

describe("Reports visual contract", () => {
  it("shows score and filing actions without adding a score-band label", async () => {
    globalThis.fetch = vi.fn(async () => ({
      status: 200,
      ok: true,
      async text() {
        return JSON.stringify({
          reports: [{
            id: "5edb02ac-7c19-48e1-a34f-54d40a8d40dc",
            originalFilename: "draft-1.pdf",
            createdAt: "2026-12-02T12:00:00.000Z",
            overallScore: 48,
            scoreLabel: "NEEDS REVISION",
            heatDefault: "Medium",
          }],
          page: 1,
          pageSize: 10,
          total: 1,
        });
      },
    }));

    render(
      <MemoryRouter>
        <AppContext.Provider value={{
          user: { id: "user-1", email: "reader@example.test" },
          authReady: true,
          setReport: vi.fn(),
          setHeat: vi.fn(),
        }}>
          <Reports />
        </AppContext.Provider>
      </MemoryRouter>,
    );

    expect(await screen.findByText("draft-1.pdf")).toBeTruthy();
    expect(screen.getByLabelText("48 out of 100")).toBeTruthy();
    expect(screen.queryByText("NEEDS REVISION")).toBeNull();
    expect(screen.getByRole("button", { name: "Open" }).className).toContain("report-open");
    expect(screen.getByRole("button", { name: "PDF" }).className).toContain("report-pdf");
    expect(screen.getByRole("button", { name: "Delete" }).className).toContain("report-delete");
  });

  it("requires confirmation before deleting a saved report", async () => {
    const requests = [];
    globalThis.fetch = vi.fn(async (url, options = {}) => {
      const path = new URL(url, window.location.origin).pathname;
      requests.push({ path, method: options.method || "GET" });
      if (path === "/api/resumes/history") {
        return {
          status: 200,
          ok: true,
          async text() {
            return JSON.stringify({
              reports: [{
                id: "5edb02ac-7c19-48e1-a34f-54d40a8d40dc",
                originalFilename: "draft-1.pdf",
                createdAt: "2026-12-02T12:00:00.000Z",
                overallScore: 48,
                heatDefault: "Medium",
              }],
              page: 1,
              pageSize: 10,
              total: 1,
            });
          },
        };
      }
      if (path === "/api/auth/csrf") {
        return { status: 200, ok: true, async text() { return '{"csrfToken":"csrf-test"}'; } };
      }
      if (options.method === "DELETE") return { status: 204, ok: true, async text() { return ""; } };
      return { status: 404, ok: false, async text() { return '{"error":"Not found"}'; } };
    });
    window.confirm = vi.fn().mockReturnValue(false);
    render(
      <MemoryRouter>
        <AppContext.Provider value={{
          user: { id: "user-1", email: "reader@example.test" },
          authReady: true,
          setReport: vi.fn(),
          setHeat: vi.fn(),
        }}>
          <Reports />
        </AppContext.Provider>
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(window.confirm).toHaveBeenCalledWith("Delete this report permanently?");
    expect(requests.some((entry) => entry.method === "DELETE")).toBe(false);

    window.confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(requests.some((entry) => entry.method === "DELETE")).toBe(true));
    expect(screen.queryByText("draft-1.pdf")).toBeNull();
  });
});
