# Design

The approved visual reference is [`design/night-desk-reference.dc.html`](design/night-desk-reference.dc.html). The implementation lives in `frontend/src/`; it contains Home, Desk, Reports, Sign in, Register, and Privacy routes.

## Palette and typography

Design tokens are in `frontend/src/styles/tokens.css`; motion primitives are in `frontend/src/styles/animations.css`.

- Headlines and roast copy: Newsreader
- Interface and resume metadata: IBM Plex Sans
- Handwriting and report stamps: Caveat
- Visual language: desk/lamp setting, paper surfaces, square corners, red editorial markings

## Screens and review

- Home: upload, heat choice, provider disclosure/consent, contact-data redaction, optional job description, and current quota.
- Desk: staged status and marking sequence, heat-dependent marks, Fixes/Rewrites/Job match/Scores panels, report download and deletion.
- Reports: account-only report history, open/download/delete actions.
- Sign in/Register: cookie-based account flow.
- Privacy: provider/data disclosure, retention, deletion controls, and limitations.

Use the development server and compare at 1440 × 900. Direct routes are `/desk`, `/reports`, `/login`, `/register`, and `/privacy`. `/desk` redirects to Home unless an analysis is available in the current app session; the product does not show fixture results.

`scripts/render-prototype.mjs` converts the design-canvas reference to static Home, marking, results, and Reports pages so they can be captured in a normal browser. It resolves the bindings and state blocks, and removes prototype event handlers. The static renderer is a capture aid, not a pixel-diff engine.

The 1440 × 900 comparison captures are in [`design/visual-comparison/`](design/visual-comparison/). App marking/results and Reports captures use a browser-only mocked API fixture; they are not real AI results or persisted reports. The prototype's static Reports cards and app's mocked account history use the same three filenames and scores. The current Home capture shows the local provider disclosure and Gemini eligibility gate; no AI request was made. See [AUDIT.md](AUDIT.md) for the itemized visual differences and browser accessibility limits. The prototype has no Sign in/Register/Privacy state, so those pages can only be checked against the written design system, not compared to a matching prototype screen.
