process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/test';
process.env.JWT_SECRET ??= 'test-secret-key';
process.env.GEMINI_API_KEY ??= 'test-gemini-key';
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const { default: app } = await import('../src/app.js');
const { User, Brief, AnalysisLog, AppSetting } = await import('../src/models/index.js');
const { signToken, COOKIE } = await import('../src/middleware/index.js');
const { ai } = await import('../src/services/gemini.js');
const { clearCaches } = await import('../src/services/core.js');
const { DEFAULT_SETTINGS, FIELD_KEYS } = await import('../src/config/index.js');

const validAiResponse = JSON.stringify({
  fields: FIELD_KEYS.map((key) => ({
    key,
    status: key === 'deliverable' ? 'confirmed' : 'missing',
    value: key === 'deliverable' ? 'Bakery website' : '',
    evidence: key === 'deliverable' ? [{ messageId: 'm1', quote: 'I need a bakery website' }] : [],
    history: [],
    vagueTerms: [],
  })),
  questions: FIELD_KEYS.filter((k) => k !== 'deliverable').map((key) => ({
    key,
    text: `Question for ${key}?`,
    reason: `Need ${key}`,
  })),
});

let mem;
let server;
let baseUrl;
let normalUser;
let demoUser;
let normalCookie;
let demoCookie;

test.before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri('briefready_analyze_test'));
  server = app.listen(0);
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;

  normalUser = await User.create({ name: 'Normal', email: 'normal@test.dev', passwordHash: 'h', role: 'user', isDemo: false, isActive: true });
  demoUser = await User.create({ name: 'Demo', email: 'demo@test.dev', passwordHash: 'h', role: 'admin', isDemo: true, isActive: true });
  normalCookie = `${COOKIE}=${signToken(normalUser)}`;
  demoCookie = `${COOKIE}=${signToken(demoUser)}`;
});

test.after(async () => {
  server?.close();
  await mongoose.disconnect();
  await mem?.stop();
});

test('Review 1 defaults are 30 guest/hr and 100 user/day, and isDemo uses per-IP hourly limit', async (t) => {
  assert.equal(DEFAULT_SETTINGS.guestAnalysesPerHour, 30);
  assert.equal(DEFAULT_SETTINGS.userAnalysesPerDay, 100);

  await AppSetting.findOneAndUpdate({ key: 'main' }, { guestAnalysesPerHour: 2, userAnalysesPerDay: 100 }, { upsert: true });
  clearCaches();

  t.mock.method(ai.models, 'generateContent', async () => ({ text: validAiResponse }));

  const callAnalyze = (ip) =>
    fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: {
        cookie: demoCookie,
        'content-type': 'application/json',
        'x-forwarded-for': ip,
      },
      body: JSON.stringify({ text: 'I need a bakery website' }),
    });

  const r1 = await callAnalyze('10.0.0.1');
  const r2 = await callAnalyze('10.0.0.1');
  const r3 = await callAnalyze('10.0.0.1');
  const r4 = await callAnalyze('10.0.0.2');

  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r3.status, 429, 'Demo user on IP 10.0.0.1 should hit per-IP hourly limit');
  assert.equal(r4.status, 200, 'Demo user on a different IP 10.0.0.2 should have its own quota');
});

test('Review 3 cancelled analyze does not save brief and Cancel then Analyse leaves one brief', async (t) => {
  await Brief.deleteMany({});
  await AnalysisLog.deleteMany({});
  await AppSetting.findOneAndUpdate({ key: 'main' }, { guestAnalysesPerHour: 30, userAnalysesPerDay: 100 }, { upsert: true });
  clearCaches();

  t.mock.method(ai.models, 'generateContent', async () => {
    await new Promise((r) => setTimeout(r, 150));
    return { text: validAiResponse };
  });

  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), 30);

  await assert.rejects(
    () =>
      fetch(`${baseUrl}/api/analyze`, {
        method: 'POST',
        headers: { cookie: normalCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ text: 'I need a bakery website', save: true }),
        signal: ctrl.signal,
      }),
    (err) => err.name === 'AbortError',
  );

  // Wait for the server-side AI call to finish and verify it did NOT save the brief, but DID log usage (Fix B)
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(await Brief.countDocuments({ userId: normalUser._id }), 0);
  assert.equal(await AnalysisLog.countDocuments({ userId: normalUser._id, result: 'ok', saved: false }), 1);

  // Now run Analyse again without cancelling -> exactly one saved brief
  const res2 = await fetch(`${baseUrl}/api/analyze`, {
    method: 'POST',
    headers: { cookie: normalCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'I need a bakery website', save: true }),
  });
  assert.equal(res2.status, 200);
  assert.equal(await Brief.countDocuments({ userId: normalUser._id }), 1);
});
