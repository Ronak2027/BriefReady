process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/test';
process.env.JWT_SECRET ??= 'test-secret-key';
process.env.GEMINI_API_KEY ??= 'test-gemini-key';
import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const { default: app } = await import('../src/app.js');
const { User, Brief, LexiconTerm, SampleRequest, AnalysisLog } = await import('../src/models/index.js');
const { signToken, COOKIE } = await import('../src/middleware/index.js');
const { FIELD_KEYS, DEFAULT_SETTINGS } = await import('../src/config/index.js');

const makeFields = () =>
  FIELD_KEYS.map((key) => ({
    key,
    status: key === 'deliverable' ? 'confirmed' : 'missing',
    value: key === 'deliverable' ? 'Website' : '',
    quote: null,
    vagueTerms: [],
    demoted: false,
    edited: false,
    aiStatus: key === 'deliverable' ? 'confirmed' : 'missing',
    aiValue: key === 'deliverable' ? 'Website' : '',
  }));

let mem;
let server;
let baseUrl;
let demoUser;
let realAdmin;
let otherUser;
let demoCookie;
let adminCookie;
let demoPw = 'DemoJudge123';

test.before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri('briefready_demo_test'));
  server = app.listen(0);
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;

  const demoHash = await bcrypt.hash(demoPw, 10);
  demoUser = await User.create({ name: 'Demo Judge', email: 'demo@judge.dev', passwordHash: demoHash, role: 'admin', isDemo: true, isActive: true });
  realAdmin = await User.create({ name: 'RealAdmin', email: 'realadmin@secret.dev', passwordHash: demoHash, role: 'admin', isDemo: false, isActive: true });
  otherUser = await User.create({ name: 'RealAlice', email: 'realalice@secret.dev', passwordHash: demoHash, role: 'user', isDemo: false, isActive: true });

  demoCookie = `${COOKIE}=${signToken(demoUser)}`;
  adminCookie = `${COOKIE}=${signToken(realAdmin)}`;

  await AnalysisLog.create({ userId: otherUser._id, result: 'ok', latencyMs: 120, inputLength: 50, model: 'test', saved: true });
  await AnalysisLog.create({ userId: demoUser._id, result: 'ok', latencyMs: 100, inputLength: 40, model: 'test', saved: true });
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
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

test('Step B demo user can view all admin tabs but every admin mutation returns 403', async () => {
  const term = await LexiconTerm.create({ term: 'vagueword', category: 'style', risk: 'low' });
  const sample = await SampleRequest.create({ title: 'S1', category: 'Web', text: 'Build a site' });

  for (const path of ['/api/admin/stats', '/api/admin/users', '/api/admin/lexicon', '/api/admin/samples', '/api/admin/settings', '/api/admin/logs']) {
    const res = await req('GET', path, demoCookie);
    assert.equal(res.status, 200, `GET ${path} should succeed`);
  }

  const blocked = [
    ['PATCH', `/api/admin/users/${otherUser._id}`, { role: 'admin' }],
    ['DELETE', `/api/admin/users/${otherUser._id}`],
    ['POST', '/api/admin/lexicon', { term: 'newterm', category: 'style', risk: 'low' }],
    ['PATCH', `/api/admin/lexicon/${term._id}`, { risk: 'high' }],
    ['DELETE', `/api/admin/lexicon/${term._id}`],
    ['POST', '/api/admin/samples', { title: 'New', text: 'Build app' }],
    ['PATCH', `/api/admin/samples/${sample._id}`, { title: 'Edited' }],
    ['DELETE', `/api/admin/samples/${sample._id}`],
    ['PUT', '/api/admin/settings', DEFAULT_SETTINGS],
  ];

  for (const [method, path, body] of blocked) {
    const res = await req(method, path, demoCookie, body);
    assert.equal(res.status, 403, `${method} ${path} should be 403`);
    assert.equal(res.data?.error?.message, 'Read-only in the demo account');
  }
});

test('Step B demo user cannot edit profile/password/delete account or delete all briefs, but can edit/delete one brief', async () => {
  const b1 = await Brief.create({
    userId: demoUser._id,
    title: 'Demo Brief 1',
    requestText: 'Build a website',
    fields: makeFields(),
    questions: [],
    counts: { confirmed: 1, unclear: 0, missing: 7 },
  });

  // Allowed: edit and delete one brief at a time
  const patched = await req('PATCH', `/api/briefs/${b1._id}`, demoCookie, { title: 'Updated Demo Brief' });
  assert.equal(patched.status, 200);
  const deletedOne = await req('DELETE', `/api/briefs/${b1._id}`, demoCookie);
  assert.equal(deletedOne.status, 204);

  // Blocked account & bulk brief actions
  const blocked = [
    ['PATCH', '/api/auth/me', { name: 'Hacked Name' }],
    ['PATCH', '/api/auth/password', { currentPassword: demoPw, newPassword: 'NewPassword123' }],
    ['DELETE', '/api/auth/me', { password: demoPw }],
    ['DELETE', '/api/briefs'],
  ];
  for (const [method, path, body] of blocked) {
    const res = await req(method, path, demoCookie, body);
    assert.equal(res.status, 403, `${method} ${path} should be 403`);
    assert.equal(res.data?.error?.message, 'Read-only in the demo account');
  }
});

test('Step B other users are masked in Overview, Users, Logs, CSV export, and search does not leak them', async () => {
  const stats = await req('GET', '/api/admin/stats', demoCookie);
  assert.equal(stats.status, 200);
  assert.equal(JSON.stringify(stats.data.recent).includes('RealAlice'), false);

  const users = await req('GET', '/api/admin/users', demoCookie);
  assert.equal(users.status, 200);
  const usersStr = JSON.stringify(users.data.items);
  assert.equal(usersStr.includes('RealAlice'), false);
  assert.equal(usersStr.includes('realalice@secret.dev'), false);
  assert.equal(usersStr.includes('RealAdmin'), false);
  assert.equal(usersStr.includes('realadmin@secret.dev'), false);

  const logs = await req('GET', '/api/admin/logs', demoCookie);
  assert.equal(logs.status, 200);
  assert.equal(JSON.stringify(logs.data.items).includes('RealAlice'), false);

  const csv = await req('GET', '/api/admin/logs?format=csv', demoCookie);
  assert.equal(csv.status, 200);
  assert.equal(csv.data.includes('RealAlice'), false);

  // Search must not reveal masked user to demo user
  const searchDemoName = await req('GET', '/api/admin/users?q=RealAlice', demoCookie);
  assert.equal(searchDemoName.status, 200);
  assert.equal(searchDemoName.data.total, 0);

  const searchDemoEmail = await req('GET', '/api/admin/users?q=realalice@secret.dev', demoCookie);
  assert.equal(searchDemoEmail.status, 200);
  assert.equal(searchDemoEmail.data.total, 0);

  // Real admin can still search normally
  const searchRealAdmin = await req('GET', '/api/admin/users?q=RealAlice', adminCookie);
  assert.equal(searchRealAdmin.status, 200);
  assert.equal(searchRealAdmin.data.total, 1);
});

test('Step B login rate limit allows >10 correct demo logins but blocks >10 wrong passwords', async () => {
  for (let i = 0; i < 12; i++) {
    const res = await req('POST', '/api/auth/login', null, { email: 'demo@judge.dev', password: demoPw });
    assert.equal(res.status, 200, `Correct login #${i + 1} should succeed`);
  }

  for (let i = 0; i < 10; i++) {
    const res = await req('POST', '/api/auth/login', null, { email: 'demo@judge.dev', password: 'WrongPassword1' });
    assert.equal(res.status, 401, `Wrong password #${i + 1} should be 401`);
  }

  const blocked = await req('POST', '/api/auth/login', null, { email: 'demo@judge.dev', password: 'WrongPassword1' });
  assert.equal(blocked.status, 429, '11th wrong password should be rate-limited with 429');
});

test('PATCH /api/admin/lexicon/:id keeps category and risk when only isActive is sent', async () => {
  const term = await LexiconTerm.create({ term: 'several', category: 'quantity', risk: 'low', hint: 'Ask exact count', isActive: true });
  const res = await req('PATCH', `/api/admin/lexicon/${term._id}`, adminCookie, { isActive: false });
  assert.equal(res.status, 200);
  assert.equal(res.data.item.isActive, false);
  assert.equal(res.data.item.category, 'quantity');
  assert.equal(res.data.item.risk, 'low');
  assert.equal(res.data.item.hint, 'Ask exact count');
});

test('/api/health says up after connection drops and comes back, and down when unreachable', async (t) => {
  const origConnect = mongoose.connect.bind(mongoose);
  const uri = mem.getUri();

  // Drop connection and simulate unreachable DB
  await mongoose.disconnect();
  t.mock.method(mongoose, 'connect', async () => {
    throw new Error('DB unreachable');
  });
  const downRes = await req('GET', '/api/health');
  assert.equal(downRes.status, 503);
  assert.deepEqual(downRes.data, { status: 'down', db: 'down' });

  // Simulate DB coming back on next /api/health call
  t.mock.restoreAll();
  t.mock.method(mongoose, 'connect', async () => origConnect(uri));
  const upRes = await req('GET', '/api/health');
  assert.equal(upRes.status, 200);
  assert.deepEqual(upRes.data, { status: 'ok', db: 'up' });
});
