import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import App from "./App.jsx";

vi.mock("./api.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    apiRequest: vi.fn(async (path) => {
      if (path === "/api/resumes/ai-info") {
        return { providerName: "GroqCloud", configured: false, disclosure: "Provider information." };
      }
      if (path === "/api/resumes/quota") return { remaining: 2, limit: 2 };
      return {};
    }),
    getCurrentUser: vi.fn().mockResolvedValue(null),
  };
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
});

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

it("renders the registration form when /register is opened directly", async () => {
  renderAt("/register");

  expect(await screen.findByRole("heading", { name: "Open a filing drawer" })).toBeTruthy();
  expect(screen.getByLabelText("Full name")).toBeTruthy();
});

it("opens registration from both the header and sign-in form links", async () => {
  const user = userEvent.setup();
  renderAt("/login");

  await user.click(within(screen.getByRole("navigation")).getByRole("link", { name: "Register" }));
  expect(await screen.findByLabelText("Full name")).toBeTruthy();

  await user.click(within(screen.getByRole("navigation")).getByRole("link", { name: "Sign in" }));
  await user.click(within(screen.getByRole("main")).getByRole("link", { name: "Register" }));
  expect(await screen.findByLabelText("Full name")).toBeTruthy();
});
