# BriefReady Roadmap

1. **Complete Live Gemini Evaluation (`server/eval/`)**
   - **Who it helps:** Engineering & QA (Prince Khalane / Ronak Agrawal) and all end users.
   - **Why now:** Deterministic rules and mocked tests are green; we need baseline accuracy numbers on real Gemini responses before tuning prompts further.
   - **What it needs:** Hand-label `expectedStatuses` in `server/eval/dataset.json` and run `node server/eval/run.js` against a live `GEMINI_API_KEY`.

2. **User Testing Sessions (`docs/USER_TESTING.md`)**
   - **Who it helps:** Freelancers, agencies, and UX (Mayuri Pawar).
   - **Why next:** Confirms first-time users can complete the paste → questions → reply loop faster than doing it by hand without guidance.
   - **What it needs:** 3–5 freelance testers running the 3-task script and recording timings and feedback.

3. **Shareable Read-Only Brief Links**
   - **Who it helps:** Freelancers sending a structured scope summary back to clients alongside the question list.
   - **Why after core UX validation:** Once the brief structure and question wording are validated by real users, a read-only link reduces copy-paste friction.
   - **What it needs:** A signed/unguessable `shareToken` on `Brief`, a public `GET /api/share/:token` endpoint, and a read-only view.

4. **Client-Side Request Templates & Industry Presets**
   - **Who it helps:** Freelancers working in repeat niches (e-commerce, SaaS, mobile apps, restaurants).
   - **Why later:** Customizing field weights and default checklists per project type builds on top of the existing `AppSetting` scoring model.
   - **What it needs:** Per-brief template selector and niche-specific default questions in `config/index.js`.
