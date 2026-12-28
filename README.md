# BriefReady

BriefReady turns vague, multi-message client requests into structured, editable project briefs. Every extracted detail is verified against the client's exact words, ranked client questions highlight delivery risks, contradictions are flagged side-by-side, and client replies update the brief without overwriting your edits.

- **Live site:** https://briefready-seven-tau.vercel.app
- **Repository:** https://github.com/Ronak2027/BriefReady

---

## Features

- **8-field structured brief:** `deliverable`, `style`, `deadline`, `pages`, `features`, `content`, `responsibilities`, and `done`, each marked **Confirmed**, **Unclear**, or **Missing**.
- **Deterministic quote verification & status rules:** Every quote is matched to an exact span in the client's message; non-calendar deadlines (e.g. `"soon"`, `"in 6 weeks"`), unnamed payment/shipping/analytics providers, and uncounted pages are automatically lowered to `Unclear`.
- **Email-thread & WhatsApp paste:** Parses header blocks, `On ... wrote:` replies, Outlook blocks, and WhatsApp exports into individual messages with sender/date attribution, quote-level highlights, and `"Earlier"` history when a newer client message overrides an older one.
- **Reply loop & undo:** Paste a client's numbered or free-text reply to settle open fields, move settled questions to **Answered**, protect hand-edited fields (`Use client's answer` / `Keep mine`), or **Undo last reply**.
- **Contradiction detection:** Flags conflicting statements (including a deterministic check for one-page sites paired with separate pages) with **First is right**, **Second is right**, **Not a conflict**, and **Undo**.
- **Guest workspace & demo account:** Guests can run analyses in a browser tab without logging in (`sessionStorage` persistence); judges and testers can also explore the shared demo account.
- **Export & Print:** Download as Markdown, copy as text, copy ranked client questions, or print cleanly with print-specific CSS.

---

## Screenshots

### Landing page
![Landing page](docs/screenshots/landing.png)

### Email-thread review
![Email-thread review](docs/screenshots/thread-review.png)

### Contradictions
![Contradictions](docs/screenshots/contradictions.png)

### Brief after a client reply
![Brief after a client reply](docs/screenshots/reply-loop.png)

### Ranked questions
![Ranked questions](docs/screenshots/questions.png)

---

## Requirements

- **Node.js:** `v22.x` (tested on `v22.21.1`)
- **npm:** `v10+`
- **MongoDB:** MongoDB Atlas URI, or use the built-in in-memory MongoDB (`npm run dev:mem`) with zero external database setup.
- **Google Gemini API Key:** Required for live AI analysis (not required to run the mocked unit/HTTP test suite).

---

## Step-by-Step Local Setup

### 1. Clone and install

#### Windows (PowerShell)
```powershell
git clone https://github.com/Ronak2027/BriefReady.git
cd BriefReady
cd server; npm install
cd ..\client; npm install
cd ..
```

#### macOS / Linux
```bash
git clone https://github.com/Ronak2027/BriefReady.git
cd BriefReady
cd server && npm install
cd ../client && npm install
cd ..
```

### 2. Configure environment variables

Copy the example files and fill in your values:

- Windows (PowerShell):
  ```powershell
  Copy-Item server\.env.example server\.env
  Copy-Item client\.env.example client\.env
  ```
- macOS / Linux:
  ```bash
  cp server/.env.example server/.env
  cp client/.env.example client/.env
  ```

#### `server/.env` variables

| Variable | Description |
| :--- | :--- |
| `PORT` | Backend port (default `5000`). |
| `NODE_ENV` | `development` locally, `production` when deployed. |
| `MONGODB_URI` | MongoDB Atlas connection string (leave blank if using `npm run dev:mem`). |
| `JWT_SECRET` | Secret string used to sign auth cookies. |
| `IP_HASH_SALT` | Secret salt for hashing client IPs in rate-limit logs. |
| `GEMINI_API_KEY` | Google Gemini API key (stays on the server only). |
| `GEMINI_MODEL` | Gemini model ID (default `gemini-3.5-flash-lite`). |
| `GEMINI_TIMEOUT_MS` | Per-attempt Gemini timeout in ms (default `30000`). |
| `CLIENT_ORIGIN` | Allowed frontend origin for CORS (e.g. `http://localhost:5173`). |
| `SEED_ADMIN_EMAIL` | Optional email for seeding the real admin user. |
| `SEED_ADMIN_PASSWORD` | Optional password for seeding the real admin user. |
| `SEED_DEMO_EMAIL` | Optional email for seeding the shared judge demo user (`isDemo: true`). |
| `SEED_DEMO_PASSWORD` | Optional password for seeding the shared judge demo user. |

#### `client/.env` variables

| Variable | Description |
| :--- | :--- |
| `VITE_DEMO_EMAIL` | Shown in the "Demo account for judges" box on `/login` (leave blank to hide). |
| `VITE_DEMO_PASSWORD` | Shown in the "Demo account for judges" box on `/login`. |

### 3. Run locally

#### Option A: Without MongoDB Atlas (`dev:mem`)
Starts an in-memory MongoDB instance and runs the seed script automatically:
```bash
# Terminal 1 (server)
cd server
npm run dev:mem

# Terminal 2 (client)
cd client
npm run dev
```

#### Option B: With MongoDB Atlas
```bash
# Seed initial lexicon, samples, and optional admin/demo accounts (run once)
cd server
npm run seed
npm run dev

# Terminal 2 (client)
cd client
npm run dev
```

Open `http://localhost:5173` in your browser.

---

## Running Tests & Production Build

```bash
# Server unit + HTTP tests (mocks Gemini, uses mongodb-memory-server)
cd server
npm test

# Client production build
cd client
npm run build
```

### Evaluation Script (`server/eval/`)
An evaluation harness lives in `server/eval/run.js` and `server/eval/dataset.json` (15 requests with empty `expectedStatuses` ready to be labeled by hand). It refuses to report accuracy until all labels are filled and calls the live Gemini API when run (`node server/eval/run.js`).

---

## Vercel Deployment

The root [vercel.json](vercel.json) configures Vercel Services:
- `frontend`: `client/` (Vite SPA with `/index.html` fallback)
- `backend`: `server/src/app.js` (Express API under `/api/*`)

Set all `server/.env` and `client/.env` variables in your Vercel project settings, deploy from `main`, and verify the Admin Console limits (`maxChars: 20000`, `guestAnalysesPerHour: 30`, `userAnalysesPerDay: 100`).

---

## Common Problems & Known Limits

- Settings saved in the database replace the defaults in the code. Change them in Admin Console → Risk Weights.
- **First-time `mongodb-memory-server` download:** `npm run dev:mem` and `npm test` need internet access on first run to download the local MongoDB binary (cached afterwards).
- **Quota / rate limits:** Guests and the shared demo account are limited per hashed IP (`30/hr` default); regular signed-in users are limited per account (`100/day` default). When Gemini is busy or rate-limited, users can view a clearly labelled static example result without losing their pasted text.
- **Character & thread limits:** Up to `20,000` characters and `20` messages per brief/thread (`300kb` Express JSON limit).

---

## Team & Roles

- **Mayur Wagh** — Leader, MERN and deployment
- **Ronak Agrawal** — Prompt engineering
- **Prince Khalane** — QA, security and ML evaluation
- **Mayuri Pawar** — Research, UX and documentation

---

## AI Tools & Libraries Disclosure

- **Core libraries:** React 19, Vite, Tailwind CSS, React Router, Axios, Recharts, Lucide React, React Hot Toast; Express 4, Mongoose, Zod, Ajv, `@google/genai`, `bcryptjs`, `jsonwebtoken`, `helmet`.
- **AI tools used:** Google Gemini is the AI model inside the product. Google Antigravity was used to write code from the team's instructions. Claude was used for planning, prompts, code review, testing and drafting documents.
