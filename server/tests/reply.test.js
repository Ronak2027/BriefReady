process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/test';
process.env.JWT_SECRET ??= 'test-secret-key';
process.env.GEMINI_API_KEY ??= 'test-gemini-key';
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const { default: app } = await import('../src/app.js');
const { User, Brief, AppSetting } = await import('../src/models/index.js');
const { signToken, COOKIE } = await import('../src/middleware/index.js');
const { ai } = await import('../src/services/gemini.js');
const { clearCaches } = await import('../src/services/core.js');
const { FIELD_KEYS } = await import('../src/config/index.js');

let mem;
let server;
let baseUrl;
let user;
let cookie;

const baseFields = () =>
  FIELD_KEYS.map((key) =>
    key === 'deliverable'
      ? {
          key,
          status: 'confirmed',
          value: 'Bakery website',
          quote: 'Need a bakery website',
          evidence: [{ messageId: 'm1', quote: 'Need a bakery website', start: 0, end: 21 }],
          history: [],
          vagueTerms: [],
          demoted: false,
          edited: false,
          aiStatus: 'confirmed',
          aiValue: 'Bakery website',
        }
      : {
          key,
          status: 'missing',
          value: '',
          quote: null,
          evidence: [],
          history: [],
          vagueTerms: [],
          demoted: false,
          edited: false,
          aiStatus: 'missing',
          aiValue: '',
        },
  );

const makeAiPayload = (overrides = {}) =>
  JSON.stringify({
    fields: FIELD_KEYS.map((key) => ({
      key,
      status: key === 'deliverable' ? 'confirmed' : 'missing',
      value: key === 'deliverable' ? 'Bakery website' : '',
      evidence: key === 'deliverable' ? [{ messageId: 'm1', quote: 'Need a bakery website' }] : [],
      history: [],
      vagueTerms: [],
      ...(overrides[key] || {}),
    })),
    questions: FIELD_KEYS.filter((k) => k !== 'deliverable' && overrides[k]?.status !== 'confirmed').map((key) => ({
      key,
      text: `What about ${key}?`,
      reason: `Need ${key}`,
    })),
  });

test.before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri('briefready_reply_test'));
  server = app.listen(0);
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;

  user = await User.create({ name: 'User', email: 'reply@test.dev', passwordHash: 'h', role: 'user', isActive: true });
  cookie = `${COOKIE}=${signToken(user)}`;
  await AppSetting.findOneAndUpdate({ key: 'main' }, { maxChars: 20000, maxMessages: 20, guestAnalysesPerHour: 30, userAnalysesPerDay: 100 }, { upsert: true });
  clearCaches();
});

test.after(async () => {
  server?.close();
  await mongoose.disconnect();
  await mem?.stop();
});

async function postJson(path, body, useCookie = cookie) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { ...(useCookie ? { cookie: useCookie } : {}), 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

test('Phase 3 reply loop: numbered answers, partial/unmentioned preservation, duplicate reply, hand-edited field, changed answer, undo, and failed AI', async (t) => {
  const brief = await Brief.create({
    userId: user._id,
    title: 'Bakery website',
    requestText: 'Need a bakery website',
    messages: [{ id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: null, kind: 'request', text: 'Need a bakery website' }],
    fields: baseFields(),
    questions: [
      { key: 'deadline', text: 'When is the deadline?', reason: 'Schedule', score: 0.9, risk: 'high', resolved: false },
      { key: 'features', text: 'Which payment provider?', reason: 'Payments', score: 0.8, risk: 'high', resolved: false },
      { key: 'style', text: 'Any style preference?', reason: 'Design', score: 0.4, risk: 'low', resolved: false },
    ],
    counts: { confirmed: 1, unclear: 0, missing: 7 },
  });

  // 1) Numbered answers settle deadline & features, while unmentioned deliverable stays untouched even if AI tries to change it
  t.mock.method(ai.models, 'generateContent', async () => ({
    text: makeAiPayload({
      deliverable: { status: 'unclear', value: 'Changed by AI', evidence: [{ messageId: 'm1', quote: 'Need a bakery website' }] },
      deadline: { status: 'confirmed', value: '15 March 2027', evidence: [{ messageId: 'm2', quote: '1. 15 March 2027' }] },
      features: { status: 'confirmed', value: 'Razorpay payments', evidence: [{ messageId: 'm2', quote: '2. Razorpay' }] },
    }),
  }));

  const r1 = await postJson(`/api/briefs/${brief._id}/reply`, { replyText: '1. 15 March 2027\n2. Razorpay' });
  assert.equal(r1.status, 200);
  assert.equal(r1.data.summary.settled, 2);
  assert.equal(r1.data.brief.fields.find((f) => f.key === 'deliverable').value, 'Bakery website'); // kept previous!
  assert.equal(r1.data.brief.fields.find((f) => f.key === 'deadline').status, 'confirmed');
  assert.equal(r1.data.brief.fields.find((f) => f.key === 'features').status, 'confirmed');
  assert.ok(r1.data.brief.answeredQuestions.some((q) => q.key === 'deadline'));
  assert.ok(r1.data.brief.answeredQuestions.some((q) => q.key === 'features'));
  assert.equal(r1.data.brief.questions.some((q) => q.key === 'deadline'), false);

  // 2) Duplicate reply rejected with 400
  const dup = await postJson(`/api/briefs/${brief._id}/reply`, { replyText: '1. 15 March 2027\n2. Razorpay' });
  assert.equal(dup.status, 400);
  assert.equal(dup.data.error.code, 'DUPLICATE_REPLY');

  // 3) Vague answer ("We will do it soon") does not confirm deadline
  t.mock.method(ai.models, 'generateContent', async () => ({
    text: makeAiPayload({
      deadline: { status: 'confirmed', value: 'Soon', evidence: [{ messageId: 'm3', quote: 'We will do it soon' }] },
    }),
  }));
  const vagueRes = await postJson(`/api/briefs/${brief._id}/reply`, { replyText: 'We will do it soon' });
  assert.equal(vagueRes.status, 200);
  assert.equal(vagueRes.data.brief.fields.find((f) => f.key === 'deadline').status, 'unclear');

  // 4) Undo restores previous snapshot
  const undoRes = await postJson(`/api/briefs/${brief._id}/undo`, {});
  assert.equal(undoRes.status, 200);
  assert.equal(undoRes.data.brief.messages.length, 2);
  assert.equal(undoRes.data.brief.fields.find((f) => f.key === 'deadline').status, 'confirmed');

  // 5) Hand-edited field is never overwritten silently; sets pendingClientUpdate
  await fetch(`${baseUrl}/api/briefs/${brief._id}`, {
    method: 'PATCH',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ fields: [{ key: 'style', status: 'confirmed', value: 'My custom style' }] }),
  });
  t.mock.method(ai.models, 'generateContent', async () => ({
    text: makeAiPayload({
      style: { status: 'confirmed', value: 'Minimalist white', evidence: [{ messageId: 'm3', quote: 'Minimalist white' }] },
      deadline: { status: 'confirmed', value: '30 March 2027', evidence: [{ messageId: 'm3', quote: '30 March 2027' }] },
    }),
  }));
  const rEdited = await postJson(`/api/briefs/${brief._id}/reply`, { replyText: 'Minimalist white and launch 30 March 2027' });
  assert.equal(rEdited.status, 200);
  const styleField = rEdited.data.brief.fields.find((f) => f.key === 'style');
  assert.equal(styleField.value, 'My custom style');
  assert.equal(styleField.pendingClientUpdate.value, 'Minimalist white');
  const dlChanged = rEdited.data.brief.fields.find((f) => f.key === 'deadline');
  assert.equal(dlChanged.value, '30 March 2027');
  assert.ok(dlChanged.history.some((h) => h.value === '15 March 2027'));

  // 6) Unrelated reply settles 0 fields
  t.mock.method(ai.models, 'generateContent', async () => ({ text: makeAiPayload() }));
  const unrel = await postJson(`/api/briefs/${brief._id}/reply`, { replyText: 'Thanks, talk tomorrow!' });
  assert.equal(unrel.status, 200);
  assert.equal(unrel.data.summary.settled, 0);
  assert.equal(unrel.data.summary.changed, 0);

  // 7) Failed AI call leaves brief unchanged
  const msgCountBefore = unrel.data.brief.messages.length;
  t.mock.method(ai.models, 'generateContent', async () => {
    const err = new Error('Down');
    err.status = 400; // non-retryable so test finishes immediately
    throw err;
  });
  const failRes = await postJson(`/api/briefs/${brief._id}/reply`, { replyText: 'New info here' });
  assert.equal(failRes.status, 502);
  const afterFail = await fetch(`${baseUrl}/api/briefs/${brief._id}`, { headers: { cookie } }).then((r) => r.json());
  assert.equal(afterFail.brief.messages.length, msgCountBefore);

  // 8) Guest reply endpoint POST /api/analyze/reply
  t.mock.method(ai.models, 'generateContent', async () => ({
    text: makeAiPayload({
      deadline: { status: 'confirmed', value: '20 April 2027', evidence: [{ messageId: 'm2', quote: '20 April 2027' }] },
    }),
  }));
  const guestRes = await postJson(
    '/api/analyze/reply',
    {
      replyText: '20 April 2027',
      brief: {
        messages: [{ id: 'm1', sender: 'Client', role: 'client', text: 'Need a bakery website' }],
        fields: baseFields(),
        questions: [{ key: 'deadline', text: 'When?', resolved: false }],
        answeredQuestions: [],
      },
    },
    null,
  );
  assert.equal(guestRes.status, 200);
  assert.equal(guestRes.data.result.fields.find((f) => f.key === 'deadline').value, '20 April 2027');
});
