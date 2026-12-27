# BriefReady Architecture

## High-Level Components

```mermaid
flowchart LR
  U[Browser / React SPA] -->|/api/*| API[Express App: server/src/app.js]
  API --> Auth[JWT Cookie + Rate Limiters]
  API --> Core[Deterministic Core: core.js / thread.js / conflictLogic.js]
  API --> Gem[Gemini Service: gemini.js]
  Gem --> GAPI[(Google Gemini API)]
  API --> DB[(MongoDB Atlas / Memory Server)]
```

- **Frontend (`client/`):** React + Vite + Tailwind SPA. Shares pure deterministic modules (`thread.js` and `conflictLogic.js`) with the server so guest interactions and server persistence behave identically.
- **Backend (`server/`):** Express 4 ES-module API (`src/app.js`) with Helmet CSP, `express.json({ limit: '300kb' })`, cookie-based JWT auth, and lazy MongoDB connection caching for serverless execution on Vercel.

---

## Message & Evidence Data Model

Each brief stores normalized messages, 8 structured fields, ranked questions, answered questions, conflicts, and vague-term spans:

```mermaid
erDiagram
  BRIEF ||--o{ MESSAGE : contains
  BRIEF ||--o{ FIELD : has_8
  BRIEF ||--o{ CONFLICT : flags
  BRIEF ||--o{ QUESTION : ranks
  FIELD ||--o{ EVIDENCE : backed_by
  FIELD ||--o{ HISTORY : tracks_earlier
  EVIDENCE }o--|| MESSAGE : references
```

- **`messages`:** `[{ id: "m1", order, sender, role: "client" | "me" | "unknown", sentAt, kind: "request" | "reply", text }]`
- **`fields`:** 8 fixed keys (`deliverable`, `style`, `deadline`, `pages`, `features`, `content`, `responsibilities`, `done`) with `status`, `value`, `evidence: [{ messageId, quote, start, end }]`, `history: [{ value, status, evidence, rejectedByUser }]`, `edited`, `aiStatus`, `aiValue`, and `pendingClientUpdate`.
- **`conflicts`:** `[{ id, fieldKeys, explanation, a, b, question, status: "open" | "first" | "second" | "dismissed", decidedByUser, previousFieldStates, previousQuestions }]`.
- **`vagueSpansByMsg`:** Per-message character offsets for lexicon vague terms.

---

## Analysis Pipeline (`analyzeText`)

```mermaid
sequenceDiagram
  participant C as Client
  participant R as Route (/api/analyze)
  participant T as Thread & Prompt Escaping
  participant G as Gemini (gemini.js)
  participant V as Verifier (core.js & conflictLogic.js)
  participant M as MongoDB

  C->>R: POST text or messages[]
  R->>R: Assign server IDs (m1..mk), check IP/user quota
  R->>T: Escape XML-like tags, wrap <message> inside <client_request>
  T->>G: Structured JSON schema call (<50s total budget with 1 retry)
  G-->>V: Raw fields, quotes, conflicts, questions
  V->>V: Exact quote verification per messageId, ignore "me" messages
  V->>V: applyStatusRules (dates, feature providers, counted/named pages)
  V->>V: verifyConflicts + deterministic one-page check + applyConflictEffects
  V->>M: Save Brief (if signed in & non-empty) + AnalysisLog
  R-->>C: Verified brief + remaining quota
```

---

## The Three Key Improvements

1. **Email-Thread Paste (`thread.js`, `core.js`):**
   - Deterministic parser splits email headers, `On ... wrote:` blocks, Outlook `-----Original Message-----` / `From/Sent/To/Subject`, and WhatsApp exports (Android/iPhone/Web), strips quoted duplicates, and orders chronologically when dates are unambiguous.
   - Multi-message requests trigger a pre-analysis review step where the user assigns `Client` vs `Me` roles, reorders, or treats as one message. Only `client` messages can confirm fields.
2. **Reply Loop (`mergeReply`, `/api/briefs/:id/reply`, `/api/analyze/reply`):**
   - Appends new client replies (deduplicating identical replies), passes active open questions to Gemini, and merges results in `mergeReply`: unmentioned fields stay untouched, hand-edited fields (`edited: true`) are never silently overwritten (surfacing `Use client's answer` / `Keep mine`), settled questions move to `Answered`, and a snapshot enables `Undo last reply`.
3. **Contradiction Detection (`conflictLogic.js`, `detectOnePageConflict`):**
   - Combines model-detected contradictions with a deterministic check for `"one-page"` / `"single page"` alongside multiple/separate pages (ignoring sections, brochures, and negated phrases like `"no separate pages"`).
   - Fields in an open conflict are lowered to `Unclear` with the contradiction question surfaced. Resolving (`first`, `second`, `dismissed`, or `open` undo) updates evidence, `history` (`Rejected by you`), and questions identically on client and server.

---

## API Endpoints

- **Auth (`/api/auth`):** `POST /register`, `POST /login`, `POST /logout`, `GET /me`, `PATCH /me`, `PATCH /password`, `DELETE /me`
- **Analysis (`/api/analyze`):** `POST /` (guest or signed-in), `POST /reply` (guest stateless reply)
- **Briefs (`/api/briefs`):** `GET /stats`, `GET /`, `GET /:id`, `PATCH /:id`, `POST /:id/reply`, `POST /:id/undo`, `POST /:id/conflict`, `POST /:id/duplicate`, `DELETE /:id`, `DELETE /`
- **Admin (`/api/admin`):** `GET /stats`, `GET/PATCH/DELETE /users`, `GET/POST/PATCH/DELETE /lexicon`, `GET/POST/PATCH/DELETE /samples`, `GET/PUT /settings`, `GET /logs` (all mutations blocked `403` for `isDemo`)
- **Public:** `GET /api/samples`, `GET /api/health`

---

## Security & Reliability

- **Untrusted input:** Pasted client text has `<client_request>`, `<message>`, and `<open_questions>` tags escaped before entering the Gemini prompt and is never rendered as HTML (`dangerouslySetInnerHTML` is unused).
- **Auth & Demo isolation:** `HttpOnly` `SameSite=Lax` JWT cookies, Helmet CSP, `express-rate-limit` (allowing valid demo logins while blocking brute-force wrong passwords), masked user PII for `isDemo` in admin views, and protection against deleting seeded `[Example]` briefs.
- **Unexpected errors:** All unexpected `500` errors return `"Something went wrong. Please try again."` without leaking database/stack details.

---

## Hardest Problem Solved

Keeping **AI output, deterministic rules, user hand-edits, reply updates, and contradiction resolution** consistent across both a stateful MongoDB backend and a stateless guest browser tab (`sessionStorage`). Sharing pure modules (`thread.js` and `conflictLogic.js`) enforced by automated byte-equality tests eliminated drift between guest and signed-in behavior while ensuring every status, quote highlight, and question rank is governed by our deterministic code rather than the LLM.
