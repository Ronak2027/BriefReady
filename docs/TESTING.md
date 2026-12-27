# BriefReady Testing Report

All automated tests below were run locally against mocked Gemini responses and `mongodb-memory-server` (no production database or live Gemini quota was used).

## Automated Test Results

### Server Test Suite (`cd server && npm test`)
- **Command:** `node --test`
- **Latest Run:** **47 / 47 passed**, `0 failed`, duration `40063.406 ms`
- **Test Files Covered:**
  - `server/tests/core.test.js`: Quote verification, status lowering rules (`applyStatusRules`), question ranking, vague-term word boundaries, empty/junk brief detection, title building (`buildBriefTitle`), guest `sessionStorage` validation (`parseGuestState`), Gemini `<50s` timeout and retry handling.
  - `server/tests/thread.test.js`: Thread parsing (headers, `Original Message`, nested `On ... wrote:` Gmail replies, Outlook blocks, WhatsApp Android/iPhone/Web), duplicate quote stripping, chronological sorting, `me`-message exclusion, latest-client-wins override, `normaliseBrief` backward compatibility, server/client `thread.js` parity.
  - `server/tests/reply.test.js`: Numbered answers, partial/unmentioned field preservation, duplicate reply rejection, hand-edited field protection (`pendingClientUpdate`), changed answers, undo, failed AI preservation, and `<open_questions>` tag escaping.
  - `server/tests/conflicts.test.js`: Deterministic one-page vs separate-pages detection (including `"a separate gallery page"` and ignoring `"no separate pages"` / sections / brochures), `First is right` / `Second is right` / `Not a conflict` / `Undo`, `rejectedByUser` persistence, question tick preservation, server/client `conflictLogic.js` parity, seeded `[Example]` validation (`aiStatus`, exact `slice(start, end)` spans, demo delete protection, duplicate unmarking), and masked `500` error responses.
  - `server/tests/analyze.test.js`: `429 RATE_LIMITED` minute countdown, cancelled analyze quota logging without saving, `20k`-char Hindi payload (`~117KB`), server-assigned message IDs, and `vagueSpansByMsg` persistence.
  - `server/tests/briefs.test.js`: `PATCH /api/briefs/:id` validation, backward compatibility for legacy malformed briefs, and ownership enforcement (`404` on another user's brief).
  - `server/tests/demo.test.js`: Demo user read-only admin enforcement (`403`), PII masking in Overview/Users/Logs/CSV/Search, and login rate-limit behavior.

### Client Production Build (`cd client && npm run build`)
- **Command:** `vite build`
- **Latest Run:** **Passed** (`2919 modules transformed`, built in `5.46s`).

---

## Bugs Found & Fixed During Testing

- `npm test` failed on Node 22 with `node --test tests` -> fixed to `node --test`.
- Status rules allowed `"in 6 weeks"` and unnamed payment/shipping categories to be `Confirmed` -> enforced deterministically in `applyStatusRules`.
- Guest refresh lost state or crashed on corrupt `sessionStorage` -> added `briefready.guest.v2`, `parseGuestState`, and `WorkspaceErrorBoundary`.
- Client `thread.js` imported from `../../../server` -> copied locally and enforced parity with a unit test.
- Contradictions panel failed to appear (`buildWorkspaceData` omitted `conflicts`), and `Second is right` wiped `Deliverable` -> fixed in `utils.js` and `conflictLogic.js`.
- Print CSS hid `<header>` tags inside cards -> scoped print hiding to top bars and `.no-print` elements.
- Seeded demo examples lacked `aiStatus` and exact quote offsets -> built examples via `verifyThreadFields`, `verifyConflicts`, `applyConflictEffects`, and `scanVague` with Mongoose validation.

---

## Known Problems / Not Checked Yet

- **Live Chrome DevTools QA:** Could not connect to Chrome (`DevToolsActivePort` ENOENT) during Phase 5, so `390px`/`768px`/`1366px` live visual checks, keyboard Tab walkthrough, and print preview remain to be verified manually in a browser.
- **Live Gemini Evaluation (`server/eval/`):** Dataset of 15 requests is prepared with empty `expectedStatuses`; accuracy against real Gemini has not been run yet so labels can be filled by hand first.
