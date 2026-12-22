# BriefReady

Turns a vague client request into an editable brief with verified quotes, a completeness checklist and ranked client questions.

## Run locally
1. `cd server && npm i` - fill `server/.env` (see `.env.example`), then `npm run seed` and `npm run dev` (API on :5000).
   - No reachable Atlas? `npm run dev:mem` runs the API on an in-memory MongoDB with seed data.
2. `cd client && npm i && npm run dev` (app on :5173, proxies /api).
3. Admin login comes from `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`.

Tests: `cd server && npm test`.
Production: `npm run build` in client, then `NODE_ENV=production node server/src/server.js` serves the app and API on one origin.

Do not paste confidential client details: text is processed by Google Gemini.
