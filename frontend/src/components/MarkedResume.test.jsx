import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import MarkedResume from "./MarkedResume.jsx";

afterEach(cleanup);

function reportWith(sections, marks = [], sectionNotes = []) {
  return {
    sections,
    analysis: {
      overallScore: 70,
      scoreLabel: "GETTING THERE",
      marks,
      sectionNotes,
    },
  };
}

describe("MarkedResume source anchoring", () => {
  it("renders a verified quote and keeps an unmatched note visible without ink", () => {
    render(<MarkedResume
      heat="Medium"
      report={reportWith(
        [{ id: "experience", heading: "EXPERIENCE", text: "Built software for customers." }],
        [
          { sectionId: "experience", quote: "Built software for customers.", type: "circle", note: { medium: "Show impact." } },
          {
            sectionId: "experience",
            quote: "Invented a false achievement.",
            type: "strike",
            placement: { status: "note_only", reason: "quote_not_found" },
            note: { medium: "Check this." },
          },
        ],
      )}
    />);

    const marked = document.querySelectorAll(".marked-phrase");
    expect(marked).toHaveLength(1);
    expect(marked[0].textContent).toBe("Built software for customers.");
    expect(screen.getByText("Check this.")).toBeTruthy();
    expect(screen.getByText(/1 of 2 marks placed/u)).toBeTruthy();
    expect(screen.getAllByText(/no sufficiently similar source text was found/u).length).toBeGreaterThan(0);
  });

  it("draws on original text across line-end hyphenation, quote styles, bullets, case, and ligatures", () => {
    const text = "• Built inter-\nnational “user-first” systems — using ﬁne-grained tools.";
    const quote = "Built inter-\nnational “user-first” systems — using ﬁne-grained tools.";
    render(<MarkedResume
      heat="Medium"
      report={reportWith(
        [{ id: "experience", heading: "EXPERIENCE", text }],
        [{
          sectionId: "experience",
          quote: "Built inter-\nnational “user-first” systems — using ﬁne-grained tools.",
          type: "circle",
          placement: { status: "placed", method: "normalized_quote" },
          note: { medium: "Add impact." },
        }],
      )}
    />);
    expect(document.querySelector(".marked-phrase")?.textContent).toBe(quote);
  });

  it("shows a note for a quote outside the analyzed cap and preserves the partial-score context", () => {
    render(<MarkedResume
      heat="Medium"
      report={{
        ...reportWith(
          [{ id: "experience", heading: "EXPERIENCE", text: "Visible analyzed resume text." }],
          [{
            sectionId: "experience",
            quote: "A later paragraph outside the cap.",
            type: "circle",
            placement: { status: "note_only", reason: "outside_text_cap" },
            note: { medium: "This later work needs review." },
          }],
        ),
        extraction: { truncated: true, notices: ["Only the first 7,000 characters were used."] },
      }}
    />);
    expect(screen.getAllByText(/outside the analyzed text limit/u).length).toBeGreaterThan(0);
    expect(screen.getByText(/partial text extract/u)).toBeTruthy();
    expect(document.querySelector(".marked-phrase")).toBeNull();
  });

  it("supports verified quotes that span preserved line breaks", () => {
    const quote = "Built software\nfor customers.";
    render(<MarkedResume
      heat="Medium"
      report={reportWith(
        [{ id: "experience", heading: "EXPERIENCE", text: quote }],
        [{ sectionId: "experience", quote, type: "strike", note: { medium: "Keep it specific." } }],
      )}
    />);

    expect(document.querySelector(".marked-phrase")?.textContent).toBe(quote);
  });

  it("includes section notes in the screen-reader annotation list", () => {
    const { container } = render(<MarkedResume
      heat="Medium"
      report={reportWith(
        [{ id: "summary", heading: "SUMMARY", text: "A focused summary." }],
        [{
          sectionId: "summary",
          quote: "A focused summary.",
          type: "circle",
          note: { mild: "Good start.", medium: "Name the role.", savage: "Pick a target." },
        }],
        [{ sectionId: "summary", note: { mild: "Name the role.", medium: "Who is this for?", savage: "Name the audience." } }],
      )}
    />);

    const annotationList = container.querySelector('ol[aria-label="Editor annotations"]');
    expect(annotationList?.textContent).toContain("circle marking on “A focused summary.”. Note: Name the role.");
    expect(annotationList?.textContent).toContain("Editor note for SUMMARY: Who is this for?");
  });

  it("retypes detected name and contact lines without duplicating them in the section", () => {
    render(<MarkedResume
      heat="Medium"
      report={reportWith([{
        id: "other",
        heading: "OTHER",
        text: "Alex Sample\nalex@example.com · Kuala Lumpur\nBuilt software for customers.",
      }])}
    />);

    expect(screen.getByText("Alex Sample").className).toContain("resume-name");
    expect(screen.getByText("alex@example.com · Kuala Lumpur").className).toContain("resume-contact");
    expect(screen.getAllByText("Alex Sample")).toHaveLength(1);
    expect(screen.getByText("Built software for customers.")).toBeTruthy();
  });

  it("does not add fixture-only pen notes to an actual report", () => {
    render(<MarkedResume
      heat="Medium"
      report={reportWith([{ id: "education", heading: "EDUCATION", text: "Bachelor of Science." }])}
    />);
    expect(screen.queryByText("No projects? A developer with nothing to show.")).toBeNull();
  });
});
