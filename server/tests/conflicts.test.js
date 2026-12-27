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
const { verifyConflicts, applyConflictEffects, resolveConflict, normaliseBrief, mergeReply, clearCaches } = await import('../src/services/core.js');
const { briefToText, parseGuestState } = await import('../../client/src/lib/utils.js');
const { FIELD_KEYS, DEFAULT_SETTINGS } = await import('../src/config/index.js');

const bakeryMsg1 = 'I want a simple one-page site for my bakery. It should have a shop, a blog, customer login, table booking and a separate gallery page. Launch on 15 January 2027. We will send the photos.';
const bakeryMsg2 = 'Actually make the launch 30 January 2027. Payments through Razorpay. Also you should provide all the photos.';

const makeFields = (overrides = {}) =>
  FIELD_KEYS.map((key) => ({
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
    ...(overrides[key] || {}),
  }));

test('Phase 4 deterministic one-page check catches bakery example when model misses it, avoids duplicates, and ignores brochures/sections', () => {
  const msgs = [{ id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: '2 Dec 2026', kind: 'request', text: bakeryMsg1 }];
  const fields = makeFields({
    deliverable: { status: 'confirmed', value: 'One-page bakery website', quote: 'simple one-page site for my bakery', evidence: [{ messageId: 'm1', quote: 'simple one-page site for my bakery', start: 9, end: 42 }] },
    pages: { status: 'confirmed', value: 'Shop, blog, login, table booking, gallery page', quote: 'a shop, a blog, customer login, table booking and a separate gallery page', evidence: [{ messageId: 'm1', quote: 'a shop, a blog, customer login, table booking and a separate gallery page', start: 59, end: 132 }] },
  });

  // 1) Model missed it -> deterministic check flags it once
  const detOnly = verifyConflicts(msgs, [], fields);
  assert.equal(detOnly.length, 1);
  assert.ok(detOnly[0].fieldKeys.includes('pages'));

  // 2) Model already flagged it -> no duplicate added
  const modelAndDet = verifyConflicts(
    msgs,
    [
      {
        fieldKeys: ['deliverable', 'pages'],
        explanation: 'One-page site conflicts with multiple separate pages.',
        a: { messageId: 'm1', quote: 'simple one-page site for my bakery' },
        b: { messageId: 'm1', quote: 'a shop, a blog, customer login, table booking and a separate gallery page' },
        question: 'One-page or multi-page?',
      },
    ],
    fields,
  );
  assert.equal(modelAndDet.length, 1);

  // 3) Lowered to Unclear + question added
  const applied = applyConflictEffects(fields, detOnly, [], DEFAULT_SETTINGS);
  assert.equal(applied.fields.find((f) => f.key === 'pages').status, 'unclear');
  assert.equal(applied.fields.find((f) => f.key === 'deliverable').status, 'unclear');
  assert.ok(applied.questions.some((q) => q.text.includes('one-page site')));

  // 4) Brochure / document / sections on one page are NOT flagged
  for (const okText of [
    'Build a one-page brochure for our shop, blog, and gallery.',
    'Need a one page document with Home, About, Contact.',
    'Build a one-page site with sections for menu, contact and photos.',
  ]) {
    const okMsgs = [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text: okText }];
    const okFields = makeFields({
      pages: { status: 'confirmed', value: okText, quote: okText, evidence: [{ messageId: 'm1', quote: okText, start: 0, end: okText.length }] },
    });
    assert.equal(verifyConflicts(okMsgs, [], okFields).length, 0, `Should not flag: ${okText}`);
  }
});

test('Phase 4 drops invented quotes, ignores replaced history (15->30 Jan), and preserves hand-edited fields', () => {
  const msgs = [
    { id: 'm1', order: 0, sender: 'Client', role: 'client', text: bakeryMsg1 },
    { id: 'm2', order: 1, sender: 'Client', role: 'client', text: bakeryMsg2 },
  ];
  const fields = makeFields({
    deliverable: { status: 'confirmed', value: 'Bakery site', edited: true, evidence: [{ messageId: 'm1', quote: 'simple one-page site for my bakery', start: 9, end: 42 }] },
    deadline: {
      status: 'confirmed',
      value: '30 January 2027',
      evidence: [{ messageId: 'm2', quote: 'make the launch 30 January 2027', start: 9, end: 40 }],
      history: [{ value: '15 January 2027', status: 'confirmed', evidence: [{ messageId: 'm1', quote: 'Launch on 15 January 2027', start: 134, end: 159 }] }],
    },
  });

  const verified = verifyConflicts(
    msgs,
    [
      // Invented quote -> dropped
      { fieldKeys: ['style'], explanation: 'Fake', a: { messageId: 'm1', quote: 'not in message' }, b: { messageId: 'm2', quote: 'Payments through Razorpay' }, question: 'Q?' },
      // Launch date change in history -> dropped (not a contradiction)
      { fieldKeys: ['deadline'], explanation: 'Date changed', a: { messageId: 'm1', quote: 'Launch on 15 January 2027' }, b: { messageId: 'm2', quote: 'make the launch 30 January 2027' }, question: 'Which date?' },
    ],
    fields,
  );
  assert.equal(verified.length, 0);

  // Hand-edited deliverable is NOT lowered by an open conflict
  const openC = [{ id: 'c1', fieldKeys: ['deliverable'], explanation: 'Conflict', a: { messageId: 'm1', quote: 'simple one-page site for my bakery', start: 9, end: 42 }, b: { messageId: 'm1', quote: 'separate gallery page', start: 111, end: 132 }, question: 'Clarify?', status: 'open' }];
  const applied = applyConflictEffects(fields, openC, [], DEFAULT_SETTINGS);
  assert.equal(applied.fields.find((f) => f.key === 'deliverable').status, 'confirmed');
});

test('Phase 4 conflict actions (First, Second, Not a conflict, Undo), export, and backward-compatible old briefs/guest data', () => {
  const msgs = [{ id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: '2 Dec 2026', text: bakeryMsg1 }];
  const fields = makeFields({
    deliverable: { status: 'confirmed', value: 'One-page bakery site', quote: 'simple one-page site for my bakery', evidence: [{ messageId: 'm1', quote: 'simple one-page site for my bakery', start: 9, end: 42 }] },
    pages: { status: 'confirmed', value: 'Shop, blog, login, booking, gallery', quote: 'a shop, a blog, customer login, table booking and a separate gallery page', evidence: [{ messageId: 'm1', quote: 'a shop, a blog, customer login, table booking and a separate gallery page', start: 59, end: 132 }] },
  });
  const conflicts = verifyConflicts(msgs, [], fields);
  const brief = { messages: msgs, ...applyConflictEffects(fields, conflicts, [], DEFAULT_SETTINGS) };

  // "Not a conflict" restores status and prevents re-flagging
  const dismissed = resolveConflict(brief, 'c1', 'dismissed');
  assert.equal(dismissed.conflicts[0].status, 'dismissed');
  assert.equal(dismissed.fields.find((f) => f.key === 'pages').status, 'confirmed');
  assert.equal(verifyConflicts(msgs, [], dismissed.fields, dismissed.conflicts).length, 0);

  // Undo restores open conflict and Unclear status
  const undone = resolveConflict(dismissed, 'c1', 'open');
  assert.equal(undone.conflicts[0].status, 'open');
  assert.equal(undone.fields.find((f) => f.key === 'pages').status, 'unclear');

  // "First is right" moves rejected second quote to history and restores chosen field
  const firstChosen = resolveConflict(undone, 'c1', 'first');
  assert.equal(firstChosen.conflicts[0].status, 'first');
  assert.equal(firstChosen.fields.find((f) => f.key === 'deliverable').status, 'confirmed');
  assert.equal(firstChosen.fields.find((f) => f.key === 'pages').status, 'unclear'); // no evidence left -> Unclear
  assert.equal(firstChosen.fields.find((f) => f.key === 'pages').history.length, 1);

  // Export includes Contradictions
  const md = briefToText('Bakery', brief.fields, brief.questions, brief.messages, brief.conflicts);
  assert.ok(md.includes('## Contradictions'));
  assert.ok(md.includes('simple one-page site for my bakery'));

  // Old brief and old guest data without conflicts still open
  const oldNorm = normaliseBrief({ requestText: 'Build a site', fields: makeFields() });
  assert.deepEqual(oldNorm.conflicts, []);
  const oldGuest = parseGuestState(JSON.stringify({ text: 'Hi', phase: 'result', data: { requestText: 'Hi', fields: makeFields(), questions: [] } }));
  assert.ok(oldGuest);
});

test('Phase 4 HTTP endpoints & reply loop settle conflict and undo restores it', async (t) => {
  const mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri('briefready_conflicts_test'));
  const srv = app.listen(0);
  const url = `http://127.0.0.1:${srv.address().port}`;

  try {
    const user = await User.create({ name: 'User C', email: 'c@test.dev', passwordHash: 'h', role: 'user', isActive: true });
    const cookie = `${COOKIE}=${signToken(user)}`;
    await AppSetting.findOneAndUpdate({ key: 'main' }, { maxChars: 20000, maxMessages: 20, userAnalysesPerDay: 100 }, { upsert: true });
    clearCaches();

    const brief = await Brief.create({
      userId: user._id,
      title: 'Bakery',
      requestText: bakeryMsg1,
      messages: [{ id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: '2 Dec 2026', kind: 'request', text: bakeryMsg1 }],
      fields: makeFields({
        deliverable: { status: 'unclear', value: 'Bakery site', evidence: [{ messageId: 'm1', quote: 'simple one-page site for my bakery', start: 9, end: 42 }], aiStatus: 'unclear', aiValue: 'Bakery site' },
        pages: { status: 'unclear', value: 'Shop, blog, gallery', evidence: [{ messageId: 'm1', quote: 'a shop, a blog, customer login, table booking and a separate gallery page', start: 59, end: 132 }], aiStatus: 'unclear', aiValue: 'Shop, blog, gallery' },
      }),
      conflicts: [
        {
          id: 'c1',
          fieldKeys: ['deliverable', 'pages'],
          explanation: 'One-page vs multi-page',
          a: { messageId: 'm1', quote: 'simple one-page site for my bakery', start: 9, end: 42 },
          b: { messageId: 'm1', quote: 'a shop, a blog, customer login, table booking and a separate gallery page', start: 59, end: 132 },
          question: 'One-page or multi-page?',
          status: 'open',
          previousFieldStates: { deliverable: { status: 'confirmed' }, pages: { status: 'confirmed' } },
        },
      ],
      questions: [{ key: 'pages', text: 'One-page or multi-page?', reason: 'Conflict', score: 0.6, risk: 'medium', resolved: false }],
      counts: { confirmed: 0, unclear: 2, missing: 6 },
    });

    // Reply settles the conflict
    t.mock.method(ai.models, 'generateContent', async () => ({
      text: JSON.stringify({
        fields: FIELD_KEYS.map((key) =>
          key === 'pages'
            ? { key, status: 'confirmed', value: '5 pages: Home, Shop, Blog, Booking, Gallery', evidence: [{ messageId: 'm2', quote: 'Make it 5 separate pages' }], history: [], vagueTerms: [] }
            : { key, status: 'missing', value: '', evidence: [], history: [], vagueTerms: [] },
        ),
        questions: [],
        conflicts: [],
      }),
    }));

    const replyRes = await fetch(`${url}/api/briefs/${brief._id}/reply`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ replyText: 'Make it 5 separate pages' }),
    }).then((r) => r.json());
    assert.equal(replyRes.brief.conflicts.length, 0);
    assert.equal(replyRes.brief.fields.find((f) => f.key === 'pages').status, 'confirmed');

    // Undo last reply brings back the conflict
    const undoRes = await fetch(`${url}/api/briefs/${brief._id}/undo`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: '{}',
    }).then((r) => r.json());
    assert.equal(undoRes.brief.conflicts.length, 1);
    assert.equal(undoRes.brief.conflicts[0].status, 'open');

    // POST /api/briefs/:id/conflict resolves via API
    const resolveRes = await fetch(`${url}/api/briefs/${brief._id}/conflict`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ conflictId: 'c1', choice: 'dismissed' }),
    }).then((r) => r.json());
    assert.equal(resolveRes.brief.conflicts[0].status, 'dismissed');
    assert.equal(resolveRes.brief.counts.confirmed, 2);
  } finally {
    srv.close();
    await mongoose.disconnect();
    await mem.stop();
  }
});
