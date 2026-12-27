process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/test';
process.env.JWT_SECRET ??= 'test-secret-key';
process.env.GEMINI_API_KEY ??= 'test-gemini-key';
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const { default: app } = await import('../src/app.js');
const { User, Brief } = await import('../src/models/index.js');
const { signToken, COOKIE } = await import('../src/middleware/index.js');
const { FIELD_KEYS } = await import('../src/config/index.js');

const makeFields = (overrides = {}) =>
  FIELD_KEYS.map((key) => ({
    key,
    status: 'missing',
    value: '',
    quote: null,
    vagueTerms: [],
    demoted: false,
    edited: false,
    aiStatus: 'missing',
    aiValue: '',
    ...(overrides[key] || {}),
  }));

let mem;
let server;
let baseUrl;
let userA;
let userB;
let cookieA;
let cookieB;

test.before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri('briefready_test'));
  server = app.listen(0);
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;

  userA = await User.create({ name: 'User A', email: 'a@test.dev', passwordHash: 'hash', role: 'user', isActive: true });
  userB = await User.create({ name: 'User B', email: 'b@test.dev', passwordHash: 'hash', role: 'user', isActive: true });
  cookieA = `${COOKIE}=${signToken(userA)}`;
  cookieB = `${COOKIE}=${signToken(userB)}`;
});

test.after(async () => {
  server?.close();
  await mongoose.disconnect();
  await mem?.stop();
});

async function req(method, path, cookie, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

test('Gap 2 PATCH /api/briefs/:id handles valid edit, invalid edits, old briefs, and ownership', async () => {
  const brief = await Brief.create({
    userId: userA._id,
    title: 'Test Brief',
    requestText: 'Build a website',
    fields: makeFields({ deliverable: { status: 'confirmed', value: 'Website', aiStatus: 'confirmed', aiValue: 'Website' } }),
    questions: [],
    counts: { confirmed: 1, unclear: 0, missing: 7 },
  });

  // 1. Valid edit
  const valid = await req('PATCH', `/api/briefs/${brief._id}`, cookieA, {
    fields: [{ key: 'style', status: 'confirmed', value: 'Minimalist' }],
  });
  assert.equal(valid.status, 200);
  assert.equal(valid.data.brief.fields.find((f) => f.key === 'style').status, 'confirmed');
  assert.equal(valid.data.brief.fields.find((f) => f.key === 'style').value, 'Minimalist');

  // 2. Confirmed with empty value -> 400
  const emptyConfirmed = await req('PATCH', `/api/briefs/${brief._id}`, cookieA, {
    fields: [{ key: 'deadline', status: 'confirmed', value: '   ' }],
  });
  assert.equal(emptyConfirmed.status, 400);

  // 3. Missing with non-empty value -> 400
  const valueMissing = await req('PATCH', `/api/briefs/${brief._id}`, cookieA, {
    fields: [{ key: 'deadline', status: 'missing', value: 'Next week' }],
  });
  assert.equal(valueMissing.status, 400);

  // 4. Old brief with Missing+value where a different field is edited -> GET normalizes & PATCH succeeds
  const oldMissingVal = await Brief.create({
    userId: userA._id,
    title: 'Old Brief 1',
    requestText: 'Build a website',
    fields: makeFields({ deadline: { status: 'missing', value: 'Next month', aiStatus: 'missing', aiValue: 'Next month' } }),
    questions: [],
    counts: { confirmed: 0, unclear: 0, missing: 8 },
  });
  const got1 = await req('GET', `/api/briefs/${oldMissingVal._id}`, cookieA);
  assert.equal(got1.status, 200);
  assert.equal(got1.data.brief.fields.find((f) => f.key === 'deadline').status, 'unclear');
  const patch1 = await req('PATCH', `/api/briefs/${oldMissingVal._id}`, cookieA, {
    fields: [{ key: 'style', status: 'confirmed', value: 'Clean' }],
  });
  assert.equal(patch1.status, 200);
  assert.equal(patch1.data.brief.fields.find((f) => f.key === 'deadline').status, 'unclear');

  // 5. Old brief with Confirmed+empty where a different field is edited -> GET normalizes & PATCH succeeds
  const oldConfirmedEmpty = await Brief.create({
    userId: userA._id,
    title: 'Old Brief 2',
    requestText: 'Build a website',
    fields: makeFields({ pages: { status: 'confirmed', value: '', aiStatus: 'confirmed', aiValue: '' } }),
    questions: [],
    counts: { confirmed: 1, unclear: 0, missing: 7 },
  });
  const got2 = await req('GET', `/api/briefs/${oldConfirmedEmpty._id}`, cookieA);
  assert.equal(got2.status, 200);
  assert.equal(got2.data.brief.fields.find((f) => f.key === 'pages').status, 'missing');
  const patch2 = await req('PATCH', `/api/briefs/${oldConfirmedEmpty._id}`, cookieA, {
    fields: [{ key: 'style', status: 'confirmed', value: 'Dark mode' }],
  });
  assert.equal(patch2.status, 200);
  assert.equal(patch2.data.brief.fields.find((f) => f.key === 'pages').status, 'missing');

  // 6. Brief owned by another user -> 404
  const otherUser = await req('PATCH', `/api/briefs/${brief._id}`, cookieB, {
    fields: [{ key: 'style', status: 'confirmed', value: 'Hacked' }],
  });
  assert.equal(otherUser.status, 404);
});
