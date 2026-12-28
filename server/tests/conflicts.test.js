process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:27017/test';
process.env.JWT_SECRET ??= 'test-secret-key';
process.env.GEMINI_API_KEY ??= 'test-gemini-key';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const { default: app } = await import('../src/app.js');
const { User, Brief, AppSetting } = await import('../src/models/index.js');
const { signToken, COOKIE } = await import('../src/middleware/index.js');
const { ai } = await import('../src/services/gemini.js');
const { verifyConflicts, verifyThreadFields, applyConflictEffects, resolveConflict, normaliseBrief, mergeReply, clearCaches } = await import('../src/services/core.js');
const { briefToText, buildWorkspaceData, parseGuestState } = await import('../../client/src/lib/utils.js');
const { EXAMPLE_RESULT, SAMPLE_REPLY } = await import('../../client/src/lib/exampleBrief.js');
const { seedDemoExamples } = await import('../src/seed/examples.js');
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

  // "First is right" on one-page conflict sets Pages="One-page site" Confirmed, moves rejected quote to history (Rejected by you)
  const firstChosen = resolveConflict(undone, 'c1', 'first');
  assert.equal(firstChosen.conflicts[0].status, 'first');
  assert.equal(firstChosen.fields.find((f) => f.key === 'deliverable').status, 'confirmed');
  const pagesAfterFirst = firstChosen.fields.find((f) => f.key === 'pages');
  assert.equal(pagesAfterFirst.status, 'confirmed');
  assert.equal(pagesAfterFirst.value, 'One-page site');
  assert.equal(pagesAfterFirst.history.length, 1);
  assert.equal(pagesAfterFirst.history[0].rejectedByUser, true);
  assert.equal(firstChosen.questions.some((q) => q.key === 'pages'), false);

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

test('Phase 4 review findings 1-9: overlap history, reply negation, dismissed persistence, unique IDs, fieldKeys isolation, overlapping conflicts, shared conflictLogic, and guest decisions', async (t) => {
  // 8: server and client conflictLogic.js copies are identical
  const srvLogic = fs.readFileSync(path.resolve(__dirname, '../src/services/conflictLogic.js'), 'utf8').replace(/\r\n/g, '\n');
  const cliLogic = fs.readFileSync(path.resolve(__dirname, '../../client/src/lib/conflictLogic.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(cliLogic, srvLogic);

  // 1: Overlapping history quote ("Launch on 15 January 2027" in history vs "15 January 2027" in model conflict) is NOT flagged
  const msgs1 = [
    { id: 'm1', order: 0, sender: 'Client', role: 'client', text: 'Launch on 15 January 2027.' },
    { id: 'm2', order: 1, sender: 'Client', role: 'client', text: 'Actually 30 January 2027.' },
  ];
  const fields1 = makeFields({
    deadline: {
      status: 'confirmed',
      value: '30 January 2027',
      evidence: [{ messageId: 'm2', quote: '30 January 2027', start: 9, end: 24 }],
      history: [{ value: '15 January 2027', status: 'confirmed', evidence: [{ messageId: 'm1', quote: 'Launch on 15 January 2027', start: 0, end: 25 }] }],
    },
  });
  const c1 = verifyConflicts(
    msgs1,
    [{ fieldKeys: ['deadline'], explanation: 'Conflict', a: { messageId: 'm1', quote: '15 January 2027' }, b: { messageId: 'm2', quote: '30 January 2027' }, question: 'Q?' }],
    fields1,
  );
  assert.equal(c1.length, 0);

  // 2: Reply "Please make it a multi-page website, not one page." settles one-page conflict even with full-stop difference
  const msgs2 = [
    { id: 'm1', order: 0, sender: 'Client', role: 'client', text: bakeryMsg1 },
    { id: 'm2', order: 1, sender: 'Client', role: 'client', text: 'Please make it a multi-page website, not one page.' },
  ];
  const fields2 = makeFields({
    deliverable: { status: 'confirmed', value: 'Multi-page bakery website', evidence: [{ messageId: 'm2', quote: 'multi-page website', start: 17, end: 35 }] },
    pages: { status: 'confirmed', value: 'Shop, blog, login, booking, gallery', evidence: [{ messageId: 'm1', quote: 'a shop, a blog, customer login, table booking and a separate gallery page', start: 58, end: 131 }] },
  });
  const mergedNeg = mergeReply(
    {
      messages: [msgs2[0]],
      fields: makeFields({
        deliverable: { status: 'unclear', value: 'Bakery site', evidence: [{ messageId: 'm1', quote: 'simple one-page site for my bakery', start: 9, end: 42 }] },
        pages: { status: 'unclear', value: 'Shop, blog', evidence: [{ messageId: 'm1', quote: 'a shop, a blog, customer login, table booking and a separate gallery page', start: 58, end: 131 }] },
      }),
      conflicts: [{ id: 'c1', fieldKeys: ['deliverable', 'pages'], a: { messageId: 'm1', quote: 'simple one-page site for my bakery', start: 9, end: 42 }, b: { messageId: 'm1', quote: 'a shop, a blog, customer login, table booking and a separate gallery page', start: 58, end: 131 }, status: 'open' }],
      questions: [],
    },
    { messages: msgs2, fields: fields2, conflicts: verifyConflicts(msgs2, [], fields2), questions: [] },
    ['m2'],
  );
  assert.equal(mergedNeg.conflicts.length, 0);
  assert.equal(mergedNeg.fields.find((f) => f.key === 'deliverable').status, 'confirmed');

  // 3 & 4: Dismissed one-page conflict does not return on overlapping/same-topic quotes, and new conflicts get unique IDs (c2)
  const dismissedOne = [{ id: 'c1', fieldKeys: ['deliverable', 'pages'], a: { messageId: 'm1', quote: 'simple one-page site for my bakery', start: 9, end: 42 }, b: { messageId: 'm1', quote: 'a shop, a blog, customer login, table booking and a separate gallery page', start: 58, end: 131 }, status: 'dismissed' }];
  const reflagged = verifyConflicts(
    msgs2,
    [{ fieldKeys: ['deliverable', 'pages'], explanation: 'Still one-page', a: { messageId: 'm1', quote: 'one-page site' }, b: { messageId: 'm1', quote: 'separate gallery page' }, question: 'Q?' }],
    fields2,
    dismissedOne,
  );
  assert.equal(reflagged.length, 0);

  const newConflictWithId = verifyConflicts(
    msgs2,
    [{ fieldKeys: ['style'], explanation: 'Style clash', a: { messageId: 'm1', quote: 'We will send the photos' }, b: { messageId: 'm2', quote: 'multi-page website' }, question: 'Q?' }],
    fields2,
    dismissedOne,
  );
  assert.equal(newConflictWithId.length, 1);
  assert.equal(newConflictWithId[0].id, 'c2');

  // 5: applyConflictEffects only lowers the conflict's own fieldKeys, not unrelated fields sharing a quote
  const sharedQuote = 'simple one-page site for my bakery';
  const f5 = makeFields({
    deliverable: { status: 'confirmed', value: 'Bakery site', evidence: [{ messageId: 'm1', quote: sharedQuote, start: 9, end: 42 }] },
    pages: { status: 'confirmed', value: 'Shop, blog', evidence: [{ messageId: 'm1', quote: 'a shop, a blog', start: 58, end: 72 }] },
    style: { status: 'confirmed', value: 'Simple', evidence: [{ messageId: 'm1', quote: sharedQuote, start: 9, end: 42 }] },
  });
  const app5 = applyConflictEffects(f5, [{ id: 'c1', fieldKeys: ['deliverable', 'pages'], a: { messageId: 'm1', quote: sharedQuote, start: 9, end: 42 }, b: { messageId: 'm1', quote: 'a shop, a blog', start: 58, end: 72 }, question: 'Q?', status: 'open' }], [], DEFAULT_SETTINGS);
  assert.equal(app5.fields.find((f) => f.key === 'style').status, 'confirmed');

  // 7: Overlapping conflicts affecting the same field restore pre-conflict status when both are dismissed
  const f7 = makeFields({ pages: { status: 'confirmed', value: '5 pages', evidence: [{ messageId: 'm1', quote: '5 pages', start: 0, end: 7 }] } });
  const c7a = { id: 'c1', fieldKeys: ['pages'], a: { messageId: 'm1', quote: '5 pages', start: 0, end: 7 }, b: { messageId: 'm1', quote: 'other', start: 8, end: 13 }, question: 'Q1?', status: 'open' };
  const c7b = { id: 'c2', fieldKeys: ['pages'], a: { messageId: 'm1', quote: '5 pages', start: 0, end: 7 }, b: { messageId: 'm1', quote: 'another', start: 14, end: 21 }, question: 'Q2?', status: 'open' };
  const b7 = { messages: [{ id: 'm1', role: 'client', text: '5 pages other another' }], ...applyConflictEffects(f7, [c7a, c7b], [], DEFAULT_SETTINGS) };
  assert.equal(b7.fields.find((f) => f.key === 'pages').status, 'unclear');
  const d1 = resolveConflict(b7, 'c1', 'dismissed');
  assert.equal(d1.fields.find((f) => f.key === 'pages').status, 'unclear'); // c2 still open
  const d2 = resolveConflict(d1, 'c2', 'dismissed');
  assert.equal(d2.fields.find((f) => f.key === 'pages').status, 'confirmed'); // both dismissed -> restored!

  // 9: Guest reply preserves decided conflicts (where rejected quote is in history) and validates strict schema
  const mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri('briefready_conflicts_p4_9'));
  const srv = app.listen(0);
  const url = `http://127.0.0.1:${srv.address().port}`;
  try {
    await AppSetting.findOneAndUpdate({ key: 'main' }, { maxChars: 20000, maxMessages: 20, guestAnalysesPerHour: 30 }, { upsert: true });
    clearCaches();
    t.mock.method(ai.models, 'generateContent', async () => ({
      text: JSON.stringify({
        fields: FIELD_KEYS.map((key) =>
          key === 'features'
            ? { key, status: 'confirmed', value: 'Razorpay', evidence: [{ messageId: 'm2', quote: 'Razorpay' }], history: [], vagueTerms: [] }
            : { key, status: 'missing', value: '', evidence: [], history: [], vagueTerms: [] },
        ),
        questions: [],
        conflicts: [],
      }),
    }));

    const guestReplyRes = await fetch(`${url}/api/analyze/reply`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        replyText: 'Razorpay',
        brief: {
          messages: [{ id: 'm1', sender: 'Client', role: 'client', text: bakeryMsg1 }],
          fields: makeFields({
            deliverable: { status: 'confirmed', value: 'One-page site', evidence: [{ messageId: 'm1', quote: 'simple one-page site for my bakery', start: 9, end: 42 }] },
            pages: {
              status: 'missing',
              value: '',
              history: [{ value: 'Shop, blog', status: 'unclear', evidence: [{ messageId: 'm1', quote: 'a shop, a blog, customer login, table booking and a separate gallery page', start: 58, end: 131 }] }],
            },
          }),
          questions: [],
          answeredQuestions: [],
          conflicts: [
            {
              id: 'c1',
              fieldKeys: ['deliverable', 'pages'],
              explanation: 'One-page vs multi-page',
              a: { messageId: 'm1', quote: 'simple one-page site for my bakery', start: 9, end: 42 },
              b: { messageId: 'm1', quote: 'a shop, a blog, customer login, table booking and a separate gallery page', start: 58, end: 131 },
              question: 'One-page or multi-page?',
              status: 'first',
              decidedByUser: true,
              previousFieldStates: {},
            },
          ],
        },
      }),
    }).then((r) => r.json());
    assert.equal(guestReplyRes.result.conflicts.length, 1);
    assert.equal(guestReplyRes.result.conflicts[0].status, 'first');
    assert.equal(guestReplyRes.result.conflicts[0].decidedByUser, true);
  } finally {
    srv.close();
    await mongoose.disconnect();
    await mem.stop();
  }
});

test('Phase 4 final findings 1-7: buildWorkspaceData keeps conflicts, no false edited, PATCH preserves conflict-lowered fields, no duplicate c2 on unrelated reply, pages restored on negation, rejectedByUser saved/reloaded, and 1 question per conflict', async (t) => {
  // 1: buildWorkspaceData keeps messages, fields, questions, conflicts, vagueSpans, vagueSpansByMsg
  const mapped = buildWorkspaceData(
    {
      briefId: 'b1',
      result: {
        title: 'Bakery',
        requestText: bakeryMsg1,
        messages: [{ id: 'm1', text: bakeryMsg1 }],
        fields: makeFields(),
        questions: [{ key: 'pages', text: 'Q?' }],
        conflicts: [{ id: 'c1', fieldKeys: ['deliverable', 'pages'], status: 'open' }],
        vagueSpans: [{ term: 'simple', start: 0, end: 6 }],
        vagueSpansByMsg: { m1: [{ term: 'simple', start: 0, end: 6 }] },
      },
    },
    '',
    bakeryMsg1,
    [],
  );
  assert.equal(mapped.conflicts.length, 1);
  assert.equal(mapped.vagueSpans.length, 1);
  assert.ok(mapped.vagueSpansByMsg.m1.length === 1);

  // 2 & 7: conflict lowers deliverable & pages without setting edited, and shows only 1 question for the conflict while pre-existing unclear keeps its own
  const msgs = [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text: bakeryMsg1 }];
  const fInit = makeFields({
    deliverable: { status: 'confirmed', value: 'One-page site', evidence: [{ messageId: 'm1', quote: 'simple one-page site for my bakery', start: 9, end: 42 }], aiStatus: 'confirmed', aiValue: 'One-page site' },
    pages: { status: 'confirmed', value: 'Shop, blog', evidence: [{ messageId: 'm1', quote: 'a shop, a blog, customer login, table booking and a separate gallery page', start: 58, end: 131 }], aiStatus: 'confirmed', aiValue: 'Shop, blog' },
    style: { status: 'unclear', value: 'Simple', evidence: [{ messageId: 'm1', quote: 'simple', start: 9, end: 15 }], aiStatus: 'unclear', aiValue: 'Simple' },
  });
  const cInit = verifyConflicts(msgs, [], fInit);
  const appInit = applyConflictEffects(fInit, cInit, [], DEFAULT_SETTINGS);
  assert.equal(appInit.fields.find((f) => f.key === 'deliverable').edited, false);
  assert.equal(appInit.fields.find((f) => f.key === 'deliverable').aiStatus, 'unclear');
  assert.equal(appInit.questions.filter((q) => q.key === 'deliverable' || q.key === 'pages').length, 1);
  assert.ok(appInit.questions.some((q) => q.key === 'style')); // pre-existing unclear keeps its own question

  // 3 & 4: unrelated reply does not duplicate c1 into c2; negation reply restores pages from before conflict
  const unrelatedMerged = mergeReply(
    { messages: msgs, ...appInit },
    {
      messages: [...msgs, { id: 'm2', order: 1, sender: 'Client', role: 'client', text: 'My phone number is 98765.' }],
      fields: appInit.fields,
      conflicts: verifyConflicts(
        [...msgs, { id: 'm2', order: 1, sender: 'Client', role: 'client', text: 'My phone number is 98765.' }],
        [],
        appInit.fields,
        appInit.conflicts,
      ),
      questions: [],
    },
    ['m2'],
  );
  assert.equal(unrelatedMerged.conflicts.length, 1);
  assert.equal(unrelatedMerged.conflicts[0].id, 'c1');

  const negMerged = mergeReply(
    { messages: msgs, ...appInit },
    {
      messages: [...msgs, { id: 'm2', order: 1, sender: 'Client', role: 'client', text: 'Please make it a multi-page website, not one page.' }],
      fields: appInit.fields.map((f) =>
        f.key === 'deliverable' ? { ...f, status: 'confirmed', value: 'Multi-page website', evidence: [{ messageId: 'm2', quote: 'multi-page website', start: 17, end: 35 }] } : f,
      ),
      conflicts: [],
      questions: [],
    },
    ['m2'],
  );
  assert.equal(negMerged.conflicts.length, 0);
  assert.equal(negMerged.fields.find((f) => f.key === 'deliverable').status, 'confirmed');
  assert.equal(negMerged.fields.find((f) => f.key === 'pages').status, 'confirmed');

  // 2 & 5 (HTTP): edit Design Style + autosave all 8 fields -> First is right still updates Deliverable/Pages and persists rejectedByUser on reload & guest reply
  const mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri('briefready_p4_final'));
  const srv = app.listen(0);
  const url = `http://127.0.0.1:${srv.address().port}`;
  try {
    const user = await User.create({ name: 'User F', email: 'f@test.dev', passwordHash: 'h', role: 'user', isActive: true });
    const cookie = `${COOKIE}=${signToken(user)}`;
    await AppSetting.findOneAndUpdate({ key: 'main' }, { maxChars: 20000, maxMessages: 20, userAnalysesPerDay: 100, guestAnalysesPerHour: 30 }, { upsert: true });
    clearCaches();

    const saved = await Brief.create({
      userId: user._id,
      title: 'Bakery',
      requestText: bakeryMsg1,
      messages: msgs,
      fields: appInit.fields,
      conflicts: appInit.conflicts,
      questions: appInit.questions,
      counts: appInit.counts,
    });

    // Simulate autosave sending all 8 fields when only style was edited
    const patchRes = await fetch(`${url}/api/briefs/${saved._id}`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        fields: appInit.fields.map((f) =>
          f.key === 'style' ? { key: 'style', status: 'confirmed', value: 'Warm rustic' } : { key: f.key, status: f.status, value: f.value },
        ),
      }),
    }).then((r) => r.json());
    assert.equal(patchRes.brief.fields.find((f) => f.key === 'deliverable').edited, false);

    // First is right still updates Deliverable & Pages and persists rejectedByUser
    const firstRes = await fetch(`${url}/api/briefs/${saved._id}/conflict`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ conflictId: 'c1', choice: 'first' }),
    }).then((r) => r.json());
    assert.equal(firstRes.brief.fields.find((f) => f.key === 'deliverable').status, 'confirmed');
    assert.equal(firstRes.brief.fields.find((f) => f.key === 'pages').status, 'confirmed');
    assert.equal(firstRes.brief.fields.find((f) => f.key === 'pages').value, 'One-page site');
    assert.equal(firstRes.brief.fields.find((f) => f.key === 'pages').history[0].rejectedByUser, true);

    const reloaded = await fetch(`${url}/api/briefs/${saved._id}`, { headers: { cookie } }).then((r) => r.json());
    assert.equal(reloaded.brief.fields.find((f) => f.key === 'pages').history[0].rejectedByUser, true);

    // Guest reply preserves rejectedByUser
    t.mock.method(ai.models, 'generateContent', async () => ({
      text: JSON.stringify({
        fields: FIELD_KEYS.map((key) => ({ key, status: 'missing', value: '', evidence: [], history: [], vagueTerms: [] })),
        questions: [],
        conflicts: [],
      }),
    }));
    const gReply = await fetch(`${url}/api/analyze/reply`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        replyText: 'Thanks',
        brief: {
          messages: msgs,
          fields: firstRes.brief.fields,
          questions: firstRes.brief.questions,
          answeredQuestions: [],
          conflicts: firstRes.brief.conflicts,
        },
      }),
    }).then((r) => r.json());
    assert.equal(gReply.result.fields.find((f) => f.key === 'pages').history[0].rejectedByUser, true);
  } finally {
    srv.close();
    await mongoose.disconnect();
    await mem.stop();
  }
});

test('Real-case findings 1 & 2: rejected text removed from value, First sets Pages=One-page site Confirmed, Second strips one-page, decided contradiction question removed across replies, and Undo restores exact state', () => {
  const text = 'I want a simple one-page site for my bakery. It should have a shop, a blog, customer login, table booking and a separate gallery page.';
  const msgs = [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text }];
  const evOnePage = { messageId: 'm1', quote: 'simple one-page site for my bakery', start: 9, end: 42 };
  const evGallery = { messageId: 'm1', quote: 'a separate gallery page', start: 112, end: 135 };

  const fields = makeFields({
    deliverable: { status: 'unclear', value: 'One-page bakery site', evidence: [evOnePage], aiStatus: 'unclear', aiValue: 'One-page bakery site' },
    pages: { status: 'unclear', value: 'simple one-page site with a separate gallery page', evidence: [evOnePage, evGallery], aiStatus: 'unclear', aiValue: 'simple one-page site with a separate gallery page' },
  });
  const conflicts = [
    {
      id: 'c1',
      fieldKeys: ['deliverable', 'pages'],
      explanation: 'One-page site disagrees with separate gallery page.',
      a: evOnePage,
      b: evGallery,
      question: 'Should this be a single one-page site or have separate pages?',
      status: 'open',
      previousFieldStates: {
        deliverable: { status: 'confirmed', value: 'One-page bakery site', evidence: [evOnePage], history: [] },
        pages: { status: 'unclear', value: 'simple one-page site with a separate gallery page', evidence: [evOnePage, evGallery], history: [] },
      },
    },
  ];
  const aiPagesQuestion = {
    key: 'pages',
    text: 'Could you clarify the exact page structure, as the request mentions both a one-page site and a separate gallery page?',
    reason: 'Contradictory page requirements.',
    score: 0.48,
    risk: 'low',
    resolved: false,
  };
  const brief = { messages: msgs, fields, conflicts, questions: [aiPagesQuestion] };

  // 1) First (one-page) chosen -> Pages becomes "One-page site" & Confirmed, old value in history with rejectedByUser, contradiction question removed
  const firstRes = resolveConflict(brief, 'c1', 'first', DEFAULT_SETTINGS);
  const pFirst = firstRes.fields.find((f) => f.key === 'pages');
  assert.equal(pFirst.value, 'One-page site');
  assert.equal(pFirst.status, 'confirmed');
  assert.equal(pFirst.history[0].value, 'simple one-page site with a separate gallery page');
  assert.equal(pFirst.history[0].rejectedByUser, true);
  assert.equal(firstRes.questions.some((q) => q.key === 'pages'), false);

  // Unrelated reply does NOT bring back the decided contradiction question
  const afterUnrelated = mergeReply(
    firstRes,
    {
      messages: [...msgs, { id: 'm2', order: 1, sender: 'Client', role: 'client', text: 'My phone is 98765.' }],
      fields: firstRes.fields,
      questions: [aiPagesQuestion],
      conflicts: [],
    },
    ['m2'],
    DEFAULT_SETTINGS,
  );
  assert.equal(afterUnrelated.questions.some((q) => /page structure|one-page site and a separate gallery/i.test(q.text)), false);

  // Undo restores exact old value, status, evidence, and questions
  const undone = resolveConflict(firstRes, 'c1', 'open', DEFAULT_SETTINGS);
  const pUndone = undone.fields.find((f) => f.key === 'pages');
  assert.equal(pUndone.value, 'simple one-page site with a separate gallery page');
  assert.equal(pUndone.evidence.length, 2);
  assert.ok(undone.questions.length >= 1);

  // 2) Second (separate pages) chosen -> Pages keeps only separate gallery page, and Deliverable no longer says "one-page"
  const secondRes = resolveConflict(brief, 'c1', 'second', DEFAULT_SETTINGS);
  assert.equal(secondRes.fields.find((f) => f.key === 'pages').value.includes('one-page'), false);
  assert.equal(secondRes.fields.find((f) => f.key === 'pages').value.includes('separate gallery page'), true);
  assert.equal(/one-page/i.test(secondRes.fields.find((f) => f.key === 'deliverable').value), false);
});

test('5.0a: Second is right keeps Deliverable ("bakery website") and its quote/status instead of setting Missing', () => {
  const text = 'I want a simple one-page site for my bakery. We also need a separate gallery page.';
  const msgs = [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text }];
  const evOnePage = { messageId: 'm1', quote: 'I want a simple one-page site for my bakery.', start: 0, end: 46 };
  const evGallery = { messageId: 'm1', quote: 'a separate gallery page', start: 59, end: 82 };

  const fields = makeFields({
    deliverable: { status: 'unclear', value: 'bakery website', evidence: [evOnePage], aiStatus: 'unclear', aiValue: 'bakery website' },
    pages: { status: 'unclear', value: 'one-page site, separate gallery page', evidence: [evOnePage, evGallery], aiStatus: 'unclear', aiValue: 'one-page site, separate gallery page' },
  });
  const conflicts = [
    {
      id: 'c1',
      fieldKeys: ['deliverable', 'pages'],
      explanation: 'One-page site disagrees with separate gallery page.',
      a: evOnePage,
      b: evGallery,
      question: 'Should this be a single one-page site or have separate pages?',
      status: 'open',
      previousFieldStates: {
        deliverable: { status: 'confirmed', value: 'bakery website', evidence: [evOnePage], history: [] },
        pages: { status: 'unclear', value: 'one-page site, separate gallery page', evidence: [evOnePage, evGallery], history: [] },
      },
    },
  ];
  const res = resolveConflict({ messages: msgs, fields, conflicts, questions: [] }, 'c1', 'second', DEFAULT_SETTINGS);
  const deliv = res.fields.find((f) => f.key === 'deliverable');
  assert.equal(deliv.status, 'confirmed');
  assert.equal(deliv.value, 'bakery website');
  assert.equal(deliv.evidence.length, 1);
  assert.equal(deliv.evidence[0].quote, evOnePage.quote);
});

test('5.0b: detectOnePageConflict flags "a separate gallery page" next to a one-page site when Gemini misses it, while still ignoring sections and brochures', () => {
  const text = 'I want a simple one-page site for my bakery. It should have a shop, a blog, customer login, table booking and a separate gallery page.';
  const msgs = [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text }];
  const verifiedFields = verifyThreadFields(msgs, [
    { key: 'deliverable', status: 'confirmed', value: 'bakery website', evidence: [{ messageId: 'm1', quote: 'I want a simple one-page site for my bakery' }] },
    { key: 'pages', status: 'confirmed', value: 'one-page site, separate gallery page', evidence: [{ messageId: 'm1', quote: 'I want a simple one-page site for my bakery' }, { messageId: 'm1', quote: 'a separate gallery page' }] },
  ]);
  const conflicts = verifyConflicts(msgs, [], verifiedFields);
  assert.equal(conflicts.length, 1);
  const applied = applyConflictEffects(verifiedFields, conflicts, [], DEFAULT_SETTINGS);
  assert.equal(applied.fields.find((f) => f.key === 'pages').status, 'unclear');

  // Still does NOT flag sections or brochure or negated separate pages
  const secText = 'I want a one-page site with sections for menu, contact and photos.';
  const secMsgs = [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text: secText }];
  const secFields = verifyThreadFields(secMsgs, [
    { key: 'pages', status: 'confirmed', value: 'one-page site', evidence: [{ messageId: 'm1', quote: 'one-page site with sections for menu, contact and photos' }] },
  ]);
  assert.equal(verifyConflicts(secMsgs, [], secFields).length, 0);

  for (const negText of [
    'I want a one-page site. No separate pages please.',
    'I want a one-page site, not a separate page.',
    'I want a one-page site without separate pages.',
  ]) {
    const negMsgs = [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text: negText }];
    const negFields = verifyThreadFields(negMsgs, [
      { key: 'pages', status: 'confirmed', value: 'one-page site', evidence: [{ messageId: 'm1', quote: negText }] },
    ]);
    assert.equal(verifyConflicts(negMsgs, [], negFields).length, 0, `Should not flag: ${negText}`);
  }
});

test('P5-review Finding 6: First is right sets Pages=One-page site Confirmed even when Pages only had the rejected quote, and Undo restores it', () => {
  const text = 'I want a simple one-page site for my bakery. We also need a separate gallery page.';
  const msgs = [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text }];
  const evOnePage = { messageId: 'm1', quote: 'a simple one-page site for my bakery', start: 7, end: 43 };
  const evGallery = { messageId: 'm1', quote: 'a separate gallery page', start: 58, end: 81 };
  const fields = makeFields({
    deliverable: { status: 'unclear', value: 'Bakery website', evidence: [evOnePage] },
    pages: { status: 'unclear', value: 'a separate gallery page', evidence: [evGallery] },
  });
  const conflicts = [
    {
      id: 'c1',
      fieldKeys: ['deliverable', 'pages'],
      explanation: 'Conflict',
      a: evOnePage,
      b: evGallery,
      question: 'One-page or separate?',
      status: 'open',
      previousFieldStates: {
        deliverable: { status: 'confirmed', value: 'Bakery website', evidence: [evOnePage], history: [] },
        pages: { status: 'unclear', value: 'a separate gallery page', evidence: [evGallery], history: [] },
      },
    },
  ];
  const brief = { messages: msgs, fields, conflicts, questions: [] };
  const firstRes = resolveConflict(brief, 'c1', 'first', DEFAULT_SETTINGS);
  const pFirst = firstRes.fields.find((f) => f.key === 'pages');
  assert.equal(pFirst.value, 'One-page site');
  assert.equal(pFirst.status, 'confirmed');
  assert.equal(pFirst.evidence.length, 1);
  assert.equal(pFirst.evidence[0].quote, evOnePage.quote);
  assert.equal(pFirst.history[0].rejectedByUser, true);

  const undone = resolveConflict(firstRes, 'c1', 'open', DEFAULT_SETTINGS);
  const pUndone = undone.fields.find((f) => f.key === 'pages');
  assert.equal(pUndone.value, 'a separate gallery page');
  assert.equal(pUndone.evidence.length, 1);
  assert.equal(pUndone.evidence[0].quote, evGallery.quote);
});

test('P5-review Findings 1, 2, 3, 7: seeded demo examples have valid aiStatus & exact slices, survive rename/conflict/reply/undo, block demo delete, and mask 500 errors', async (t) => {
  assert.equal(/^\d+\./.test(SAMPLE_REPLY), false);

  const assertExactSlices = (briefObj, label) => {
    const msgMap = new Map(briefObj.messages.map((m) => [m.id, m.text]));
    for (const f of briefObj.fields) {
      for (const ev of f.evidence || []) {
        assert.equal(msgMap.get(ev.messageId).slice(ev.start, ev.end), ev.quote, `${label} field ${f.key} evidence mismatch`);
      }
      for (const h of f.history || []) {
        for (const ev of h.evidence || []) {
          assert.equal(msgMap.get(ev.messageId).slice(ev.start, ev.end), ev.quote, `${label} field ${f.key} history mismatch`);
        }
      }
    }
    for (const c of briefObj.conflicts || []) {
      assert.equal(msgMap.get(c.a.messageId).slice(c.a.start, c.a.end), c.a.quote, `${label} conflict a mismatch`);
      assert.equal(msgMap.get(c.b.messageId).slice(c.b.start, c.b.end), c.b.quote, `${label} conflict b mismatch`);
    }
    for (let i = 1; i < (briefObj.questions || []).length; i++) {
      assert.ok(briefObj.questions[i - 1].score >= briefObj.questions[i].score, `${label} questions not sorted by score`);
    }
  };
  assertExactSlices(EXAMPLE_RESULT, 'EXAMPLE_RESULT');

  const mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  const srv = app.listen(0);
  const url = `http://127.0.0.1:${srv.address().port}`;
  try {
    const demoUser = await User.create({ name: 'Demo Judge', email: 'demo@p5.test', role: 'admin', isDemo: true, passwordHash: 'x' });
    const otherBrief = await Brief.create({
      userId: demoUser._id,
      title: 'Judge custom brief',
      requestText: 'Need a logo',
      messages: [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text: 'Need a logo' }],
      fields: makeFields({ deliverable: { status: 'confirmed', value: 'Logo', aiStatus: 'confirmed', aiValue: 'Logo' } }),
      questions: [],
      conflicts: [],
      counts: { confirmed: 1, unclear: 0, missing: 7 },
    });

    // Simulate an old broken seeded example without aiStatus inserted directly
    await Brief.collection.insertOne({
      userId: demoUser._id,
      title: '[Example] Bakery website (Email thread & Contradiction)',
      requestText: 'old broken',
      fields: [{ key: 'deliverable', status: 'unclear', value: 'Old' }],
      model: 'seeded-example',
    });

    const seeded = await seedDemoExamples(demoUser, []);
    assert.equal(seeded.length, 2);
    for (const s of seeded) assertExactSlices(s, s.title);
    assert.ok(await Brief.findById(otherBrief._id), 'seedDemoExamples must not touch other briefs');

    const bakeryId = seeded[0]._id.toString();
    const cookie = `${COOKIE}=${signToken(demoUser)}`;

    // Rename -> 200
    const ren = await fetch(`${url}/api/briefs/${bakeryId}`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Renamed Demo Bakery' }),
    });
    assert.equal(ren.status, 200);

    // Conflict choices + Undo -> all 200
    for (const choice of ['first', 'open', 'second', 'open', 'dismissed', 'open']) {
      const cr = await fetch(`${url}/api/briefs/${bakeryId}/conflict`, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ conflictId: 'c1', choice }),
      });
      assert.equal(cr.status, 200, `conflict choice ${choice} should return 200`);
    }

    // Reply + Undo reply -> 200
    t.mock.method(ai.models, 'generateContent', async () => ({
      text: JSON.stringify({
        fields: FIELD_KEYS.map((key) => ({ key, status: 'missing', value: '', evidence: [], history: [], vagueTerms: [] })),
        questions: [],
        conflicts: [],
      }),
    }));
    const rep = await fetch(`${url}/api/briefs/${bakeryId}/reply`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ replyText: 'Thanks for the update' }),
    });
    assert.equal(rep.status, 200);
    const und = await fetch(`${url}/api/briefs/${bakeryId}/undo`, { method: 'POST', headers: { cookie } });
    assert.equal(und.status, 200);

    // Demo cannot delete seeded example or delete all
    const delOne = await fetch(`${url}/api/briefs/${bakeryId}`, { method: 'DELETE', headers: { cookie } });
    assert.equal(delOne.status, 403);
    const delAll = await fetch(`${url}/api/briefs`, { method: 'DELETE', headers: { cookie } });
    assert.equal(delAll.status, 403);

    // 6.0b: Duplicating an [Example] brief gives isExample: false, no "[Example]" prefix, can be deleted by demo, and survives re-seeding
    const dupRes = await fetch(`${url}/api/briefs/${bakeryId}/duplicate`, { method: 'POST', headers: { cookie } });
    assert.equal(dupRes.status, 201);
    const dupBody = await dupRes.json();
    assert.equal(dupBody.brief.isExample, false);
    assert.equal(/\[Example\]/i.test(dupBody.brief.title), false);
    const delDup = await fetch(`${url}/api/briefs/${dupBody.brief.id}`, { method: 'DELETE', headers: { cookie } });
    assert.equal(delDup.status, 204);

    // Re-seeding restores renamed example title
    const reseeded = await seedDemoExamples(demoUser, []);
    assert.equal(reseeded[0].title, '[Example] Bakery website (Email thread & Contradiction)');

    // Finding 7: unexpected 500 error masks raw database error message
    t.mock.method(Brief, 'findOne', () => { throw new Error('Brief validation failed: fields.6.aiStatus: Path `aiStatus` is required'); });
    const err500 = await fetch(`${url}/api/briefs/${bakeryId}`, { headers: { cookie } });
    assert.equal(err500.status, 500);
    const errBody = await err500.json();
    assert.equal(errBody.error.message, 'Something went wrong. Please try again.');
  } finally {
    srv.close();
    await mongoose.disconnect();
    await mem.stop();
  }
});

test('Live-site Bug 1: deadline recovers from all 5 model slips, ignores me/non-deadline/header dates, and flags 2 dates in one message', () => {
  const msgs = [
    { id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: '2 Dec 2026', text: 'Launch on 15 January 2027.' },
    { id: 'm2', order: 1, sender: 'Client', role: 'client', sentAt: '5 Dec 2026', text: 'Actually make the launch 30 January 2027.' },
  ];
  const slips = [
    // 1. Right quote, wrong messageId
    { key: 'deadline', status: 'confirmed', value: '30 January 2027', evidence: [{ messageId: 'm1', quote: 'Actually make the launch 30 January 2027.' }], history: [{ value: '15 January 2027', status: 'confirmed', evidence: [{ messageId: 'm1', quote: 'Launch on 15 January 2027.' }] }] },
    // 2. Same quote in both evidence and history
    { key: 'deadline', status: 'confirmed', value: '30 January 2027', evidence: [{ messageId: 'm2', quote: 'Actually make the launch 30 January 2027.' }], history: [{ value: '30 January 2027', status: 'confirmed', evidence: [{ messageId: 'm2', quote: 'Actually make the launch 30 January 2027.' }] }, { value: '15 January 2027', status: 'confirmed', evidence: [{ messageId: 'm1', quote: 'Launch on 15 January 2027.' }] }] },
    // 3. Only old quote in evidence
    { key: 'deadline', status: 'confirmed', value: '15 January 2027', evidence: [{ messageId: 'm1', quote: 'Launch on 15 January 2027.' }] },
    // 4. Slightly changed quote
    { key: 'deadline', status: 'confirmed', value: '30 January 2027', evidence: [{ messageId: 'm2', quote: 'Make launch 30 January 2027' }] },
    // 5. No evidence
    { key: 'deadline', status: 'missing', value: '', evidence: [] },
  ];
  for (const slip of slips) {
    const out = verifyThreadFields(msgs, [slip]);
    const dl = out.find((f) => f.key === 'deadline');
    assert.equal(dl.status, 'confirmed');
    assert.equal(dl.value, '30 January 2027');
    assert.ok(dl.history.some((h) => h.value.includes('15 January 2027')));
  }

  // Ignores "me" messages, non-deadline dates (opened, founded, meeting, invoice), and header dates
  const nonDlMsgs = [
    { id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: '2 Dec 2026', text: 'Our bakery opened on 10 May 2020. Invoice sent on 1 June 2026. Meeting on 5 June 2026.' },
    { id: 'm2', order: 1, sender: 'Me', role: 'me', sentAt: '3 Dec 2026', text: 'We can launch on 20 March 2027.' },
  ];
  const nonDlOut = verifyThreadFields(nonDlMsgs, [{ key: 'deadline', status: 'missing', value: '', evidence: [] }]);
  assert.equal(nonDlOut.find((f) => f.key === 'deadline').status, 'missing');

  // Two different deadline dates in one message -> Unclear
  const twoDatesMsgs = [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text: 'Launch on 15 January 2027. Or maybe deliver by 30 January 2027.' }];
  const twoOut = verifyThreadFields(twoDatesMsgs, [{ key: 'deadline', status: 'missing', value: '', evidence: [] }]);
  assert.equal(twoOut.find((f) => f.key === 'deadline').status, 'unclear');
});

test('Live-site Bug 2: reply rejecting one-page overrides earlier First is right choice and Undo restores it', () => {
  const m1Text = 'I want a simple one-page site for my bakery. It should have a shop, a blog, customer login, table booking and a separate gallery page.';
  const msgs = [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text: m1Text }];
  const evOnePage = { messageId: 'm1', quote: 'a simple one-page site for my bakery', start: m1Text.indexOf('a simple one-page site for my bakery'), end: m1Text.indexOf('a simple one-page site for my bakery') + 36 };
  const evGallery = { messageId: 'm1', quote: 'a separate gallery page', start: m1Text.indexOf('a separate gallery page'), end: m1Text.indexOf('a separate gallery page') + 23 };

  const initial = {
    messages: msgs,
    fields: makeFields({
      deliverable: { status: 'unclear', value: 'Bakery website', evidence: [evOnePage] },
      pages: { status: 'unclear', value: 'One-page site, shop, blog, separate gallery page', evidence: [evOnePage, evGallery] },
    }),
    conflicts: [
      {
        id: 'c1',
        fieldKeys: ['deliverable', 'pages'],
        explanation: 'One-page vs separate gallery page.',
        a: evOnePage,
        b: evGallery,
        question: 'One-page or separate pages?',
        status: 'open',
        previousFieldStates: {
          deliverable: { status: 'confirmed', value: 'Bakery website', evidence: [evOnePage], history: [] },
          pages: { status: 'unclear', value: 'One-page site, shop, blog, separate gallery page', evidence: [evOnePage, evGallery], history: [] },
        },
      },
    ],
    questions: [],
  };

  const afterFirst = resolveConflict(initial, 'c1', 'first', DEFAULT_SETTINGS);
  assert.equal(afterFirst.fields.find((f) => f.key === 'pages').value, 'One-page site');
  assert.equal(afterFirst.fields.find((f) => f.key === 'pages').status, 'confirmed');

  const m2Text = 'Please make it a multi-page website, not one page.';
  const afterReply = mergeReply(
    afterFirst,
    {
      messages: [...msgs, { id: 'm2', order: 1, sender: 'Client', role: 'client', text: m2Text }],
      fields: makeFields({
        deliverable: { status: 'confirmed', value: 'Multi-page bakery website', evidence: [{ messageId: 'm2', quote: 'multi-page website' }] },
      }),
      questions: [],
      conflicts: [],
    },
    ['m2'],
    DEFAULT_SETTINGS,
  );

  const pAfter = afterReply.fields.find((f) => f.key === 'pages');
  assert.equal(pAfter.value.includes('One-page site'), false);
  assert.ok(pAfter.value.includes('separate gallery page'));
  assert.ok(pAfter.evidence.some((e) => e.quote === 'a separate gallery page'));
  assert.ok(pAfter.history.some((h) => h.value === 'One-page site'));
  assert.equal(afterReply.conflicts[0].settledByReply, true);
  assert.equal(afterReply.conflicts[0].decidedByUser, false);
});

test('Live-site Bug 3: Stripe reply keeps shop, blog, login, booking and moves only Razorpay to Earlier', () => {
  const m1Text = 'It should have a shop, a blog, customer login, table booking. Payments through Razorpay.';
  const m2Text = 'Use Stripe for payments.';
  const evOther = { messageId: 'm1', quote: 'a shop, a blog, customer login, table booking', start: m1Text.indexOf('a shop'), end: m1Text.indexOf('a shop') + 45 };
  const evRazor = { messageId: 'm1', quote: 'Payments through Razorpay', start: m1Text.indexOf('Payments through Razorpay'), end: m1Text.indexOf('Payments through Razorpay') + 25 };

  const prev = {
    messages: [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text: m1Text }],
    fields: makeFields({
      features: {
        status: 'confirmed',
        value: 'Shop, blog, customer login, table booking, Razorpay payments',
        evidence: [evOther, evRazor],
      },
    }),
    questions: [],
    conflicts: [],
  };

  const merged = mergeReply(
    prev,
    {
      messages: [
        { id: 'm1', order: 0, sender: 'Client', role: 'client', text: m1Text },
        { id: 'm2', order: 1, sender: 'Client', role: 'client', text: m2Text },
      ],
      fields: makeFields({
        features: {
          status: 'confirmed',
          value: 'Stripe payments',
          evidence: [{ messageId: 'm2', quote: 'Use Stripe for payments', start: 0, end: 23 }],
        },
      }),
      questions: [],
      conflicts: [],
    },
    ['m2'],
    DEFAULT_SETTINGS,
  );

  const feat = merged.fields.find((f) => f.key === 'features');
  assert.equal(feat.status, 'confirmed');
  assert.ok(feat.value.toLowerCase().includes('shop'));
  assert.ok(feat.value.toLowerCase().includes('blog'));
  assert.ok(feat.value.toLowerCase().includes('stripe'));
  assert.ok(feat.evidence.some((e) => e.quote.includes('shop')));
  assert.ok(feat.evidence.some((e) => e.quote.includes('Stripe')));
  assert.ok(feat.history.some((h) => h.value.includes('Razorpay')));
});

test('Freeze fix 1: reply overriding First is right strips standalone "one-page" leaving "gallery page" (Unclear when 1 page, Confirmed when 2+)', () => {
  const m1Text = 'I want a one-page site and a separate gallery page.';
  const msgs = [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text: m1Text }];
  const evOnePage = { messageId: 'm1', quote: 'a one-page site', start: m1Text.indexOf('a one-page site'), end: m1Text.indexOf('a one-page site') + 15 };
  const evGallery = { messageId: 'm1', quote: 'a separate gallery page', start: m1Text.indexOf('a separate gallery page'), end: m1Text.indexOf('a separate gallery page') + 23 };

  const initial = {
    messages: msgs,
    fields: makeFields({
      deliverable: { status: 'unclear', value: 'Website', evidence: [evOnePage] },
      pages: { status: 'unclear', value: 'one-page, gallery page', evidence: [evOnePage, evGallery] },
    }),
    conflicts: [
      {
        id: 'c1',
        fieldKeys: ['deliverable', 'pages'],
        explanation: 'Conflict',
        a: evOnePage,
        b: evGallery,
        question: 'One-page or separate?',
        status: 'open',
        previousFieldStates: {
          deliverable: { status: 'confirmed', value: 'Website', evidence: [evOnePage], history: [] },
          pages: { status: 'unclear', value: 'one-page, gallery page', evidence: [evOnePage, evGallery], history: [] },
        },
      },
    ],
    questions: [],
  };

  const afterFirst = resolveConflict(initial, 'c1', 'first', DEFAULT_SETTINGS);
  const afterReply = mergeReply(
    afterFirst,
    {
      messages: [...msgs, { id: 'm2', order: 1, sender: 'Client', role: 'client', text: 'Please make it a multi-page website, not one page.' }],
      fields: makeFields({}),
      questions: [],
      conflicts: [],
    },
    ['m2'],
    DEFAULT_SETTINGS,
  );
  const pages = afterReply.fields.find((f) => f.key === 'pages');
  assert.equal(pages.value, 'gallery page');
  assert.equal(pages.status, 'unclear');
});

test('Freeze fix 2: Features stays Confirmed when reply only replaces Razorpay with Stripe even if Gemini returns unclear', () => {
  const m1Text = 'It should have a shop, a blog, customer login, table booking. Payments through Razorpay.';
  const m2Text = 'Use Stripe for payments.';
  const evOther = { messageId: 'm1', quote: 'a shop, a blog, customer login, table booking', start: m1Text.indexOf('a shop'), end: m1Text.indexOf('a shop') + 45 };
  const evRazor = { messageId: 'm1', quote: 'Payments through Razorpay', start: m1Text.indexOf('Payments through Razorpay'), end: m1Text.indexOf('Payments through Razorpay') + 25 };

  const prev = {
    messages: [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text: m1Text }],
    fields: makeFields({
      features: { status: 'confirmed', value: 'Shop, blog, customer login, table booking, Razorpay payments', evidence: [evOther, evRazor] },
    }),
    questions: [],
    conflicts: [],
  };
  const merged = mergeReply(
    prev,
    {
      messages: [
        { id: 'm1', order: 0, sender: 'Client', role: 'client', text: m1Text },
        { id: 'm2', order: 1, sender: 'Client', role: 'client', text: m2Text },
      ],
      fields: makeFields({
        features: { status: 'unclear', value: 'Stripe payments', evidence: [{ messageId: 'm2', quote: 'Use Stripe for payments', start: 0, end: 23 }] },
      }),
      questions: [{ key: 'features', text: 'Any other features?' }],
      conflicts: [],
    },
    ['m2'],
    DEFAULT_SETTINGS,
  );
  assert.equal(merged.fields.find((f) => f.key === 'features').status, 'confirmed');
  assert.equal(merged.questions.some((q) => q.key === 'features'), false);
});

test('Freeze fix 3: recoverDeadlineFromMessages ignores negative, past, and customer-delivery sentences, and flags 2 dates in one sentence', () => {
  const ignoreCases = [
    'We do not want to launch on 15 January 2027.',
    'We cannot launch before 10 January 2027.',
    'We went live on 5 March 2020 with our old site.',
    'The last developer delivered on 5 March 2024.',
    'Delivery to customers starts 5 March 2027.',
  ];
  for (const txt of ignoreCases) {
    const out = verifyThreadFields([{ id: 'm1', order: 0, sender: 'Client', role: 'client', text: txt }], [{ key: 'deadline', status: 'missing', value: '', evidence: [] }]);
    assert.equal(out.find((f) => f.key === 'deadline').status, 'missing', `Should ignore: ${txt}`);
  }

  const twoInOne = verifyThreadFields(
    [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text: 'Deliver on 5 March 2027 or launch 9 April 2027.' }],
    [{ key: 'deadline', status: 'missing', value: '', evidence: [] }],
  );
  assert.equal(twoInOne.find((f) => f.key === 'deadline').status, 'unclear');
});

test('Post-freeze Fix 1: ONE_PAGE_REJECT_RE in detectOnePageConflict/model conflict is skipped, and reply rejecting one-page works for no choice, First, Second, and Undo', async (t) => {
  const m1Text = 'I want a simple one-page site for my bakery. It should have a shop, a blog, and a separate gallery page.';
  const m2Text = 'Please make it a multi-page website, not one page.';
  const evOnePage = { messageId: 'm1', quote: 'a simple one-page site for my bakery', start: m1Text.indexOf('a simple one-page site for my bakery'), end: m1Text.indexOf('a simple one-page site for my bakery') + 36 };
  const evGallery = { messageId: 'm1', quote: 'a separate gallery page', start: m1Text.indexOf('a separate gallery page'), end: m1Text.indexOf('a separate gallery page') + 23 };

  // Model conflict quoting rejection phrase must be dropped, and detectOnePageConflict must not pick rejection quote
  const msgs2 = [
    { id: 'm1', order: 0, sender: 'Client', role: 'client', text: m1Text },
    { id: 'm2', order: 1, sender: 'Client', role: 'client', text: m2Text },
  ];
  const fWithRejectEv = makeFields({
    deliverable: { status: 'confirmed', value: 'Bakery website', evidence: [{ messageId: 'm2', quote: 'multi-page website, not one page', start: m2Text.indexOf('multi-page website, not one page'), end: m2Text.indexOf('multi-page website, not one page') + 32 }] },
    pages: { status: 'unclear', value: 'gallery page', evidence: [evGallery] },
  });
  const modelRejectConflict = [{ fieldKeys: ['deliverable', 'pages'], explanation: 'Conflict', a: { messageId: 'm2', quote: 'multi-page website, not one page' }, b: evGallery, question: 'Q?' }];
  assert.equal(verifyConflicts(msgs2, modelRejectConflict, fWithRejectEv).length, 0);

  const mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  const srv = app.listen(0);
  const url = `http://127.0.0.1:${srv.address().port}`;
  try {
    const user = await User.create({ name: 'Test User', email: 'postfreeze@test.com', passwordHash: 'x' });
    const cookie = `${COOKIE}=${signToken(user)}`;
    t.mock.method(ai.models, 'generateContent', async () => ({
      text: JSON.stringify({
        fields: FIELD_KEYS.map((key) =>
          key === 'deliverable'
            ? { key, status: 'confirmed', value: 'Multi-page bakery website', evidence: [{ messageId: 'm2', quote: 'Please make it a multi-page website, not one page.' }], history: [], vagueTerms: [] }
            : key === 'pages'
              ? { key, status: 'unclear', value: 'gallery page', evidence: [evGallery], history: [], vagueTerms: [] }
              : { key, status: 'missing', value: '', evidence: [], history: [], vagueTerms: [] },
        ),
        questions: [],
        conflicts: [{ fieldKeys: ['deliverable', 'pages'], explanation: 'Conflict', a: { messageId: 'm2', quote: 'not one page' }, b: evGallery, question: 'Which?' }],
      }),
    }));

    for (const mode of ['open', 'first', 'second']) {
      const baseBrief = await Brief.create({
        userId: user._id,
        title: `Test ${mode}`,
        requestText: m1Text,
        messages: [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text: m1Text }],
        fields: makeFields({
          deliverable: { status: 'unclear', value: 'Bakery website', aiStatus: 'unclear', aiValue: 'Bakery website', evidence: [evOnePage] },
          pages: { status: 'unclear', value: 'one-page, gallery page', aiStatus: 'unclear', aiValue: 'one-page, gallery page', evidence: [evOnePage, evGallery] },
        }),
        conflicts: [
          {
            id: 'c1',
            fieldKeys: ['deliverable', 'pages'],
            explanation: 'Conflict',
            a: evOnePage,
            b: evGallery,
            question: 'One-page or separate?',
            status: 'open',
            previousFieldStates: {
              deliverable: { status: 'confirmed', value: 'Bakery website', evidence: [evOnePage], history: [] },
              pages: { status: 'unclear', value: 'one-page, gallery page', evidence: [evOnePage, evGallery], history: [] },
            },
          },
        ],
        questions: [],
        counts: { confirmed: 0, unclear: 2, missing: 6 },
      });

      if (mode !== 'open') {
        const cr = await fetch(`${url}/api/briefs/${baseBrief._id}/conflict`, {
          method: 'POST',
          headers: { cookie, 'content-type': 'application/json' },
          body: JSON.stringify({ conflictId: 'c1', choice: mode }),
        });
        assert.equal(cr.status, 200);
      }

      const rep = await fetch(`${url}/api/briefs/${baseBrief._id}/reply`, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ replyText: m2Text }),
      }).then((r) => r.json());

      assert.equal(rep.brief.conflicts.some((c) => c.status === 'open'), false, `${mode}: no open conflict`);
      assert.equal(rep.brief.fields.find((f) => f.key === 'deliverable').status, 'confirmed', `${mode}: Deliverable Confirmed`);
      assert.equal(/one[\s-]?page/i.test(rep.brief.fields.find((f) => f.key === 'pages').value), false, `${mode}: Pages without one-page`);

      const und = await fetch(`${url}/api/briefs/${baseBrief._id}/undo`, { method: 'POST', headers: { cookie } }).then((r) => r.json());
      assert.equal(und.brief.messages.length, 1, `${mode}: Undo restores message count`);
      assert.equal(und.brief.conflicts[0].status, mode, `${mode}: Undo restores conflict status`);
    }
  } finally {
    srv.close();
    await mongoose.disconnect();
    await mem.stop();
  }
});

test('User-testing items 3 & 5: Answered uses quote from reply (not older quote), and openQuestions excludes resolved questions', () => {
  const m1Text = 'We need a shop, a blog, and payment integration.';
  const m2Text = 'Use Razorpay for payments.';
  const evShop = { messageId: 'm1', quote: 'a shop, a blog, and payment integration', start: 8, end: 48 };
  const evRazor = { messageId: 'm2', quote: 'Use Razorpay for payments.', start: 0, end: 26 };

  const prev = {
    messages: [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text: m1Text }],
    fields: makeFields({
      features: { status: 'unclear', value: 'Shop, blog, payment integration', evidence: [evShop] },
      deadline: { status: 'missing', value: '' },
      done: { status: 'missing', value: '' },
    }),
    questions: [
      { key: 'features', text: 'Which payment provider?', reason: 'Unclear', score: 0.64, risk: 'medium', resolved: false },
      { key: 'deadline', text: 'When is the deadline?', reason: 'Missing', score: 0.9, risk: 'high', resolved: true },
      { key: 'done', text: 'What is Definition of Done?', reason: 'Missing', score: 0.9, risk: 'high', resolved: false },
    ],
    answeredQuestions: [],
    conflicts: [],
  };

  const merged = mergeReply(
    prev,
    {
      messages: [
        { id: 'm1', order: 0, sender: 'Client', role: 'client', text: m1Text },
        { id: 'm2', order: 1, sender: 'Client', role: 'client', text: m2Text },
      ],
      fields: makeFields({
        features: { status: 'confirmed', value: 'Shop, blog, Razorpay payments', evidence: [evShop, evRazor] },
      }),
      questions: [
        { key: 'deadline', text: 'When is the deadline?' },
        { key: 'done', text: 'What is Definition of Done?' },
      ],
      conflicts: [],
    },
    ['m2'],
    DEFAULT_SETTINGS,
  );

  const ansFeat = merged.answeredQuestions.find((a) => a.key === 'features');
  assert.ok(ansFeat);
  assert.equal(ansFeat.answer, 'Use Razorpay for payments.');
  assert.equal(ansFeat.messageId, 'm2');
  // deadline was marked resolved: true, so it is excluded from openQuestions (6 remaining out of 7 ranked)
  assert.equal(merged.questions.find((q) => q.key === 'deadline')?.resolved, true);
  assert.equal(merged.summary.openQuestions, merged.questions.filter((q) => !q.resolved).length);
  assert.equal(merged.summary.openQuestions, 6);
});

test('5.0c: Resolved question ticks and edited question text survive First, Second, Not a conflict, and Undo', () => {
  const text = 'I want a simple one-page site for my bakery and a separate gallery page.';
  const msgs = [{ id: 'm1', order: 0, sender: 'Client', role: 'client', text }];
  const evOnePage = { messageId: 'm1', quote: 'one-page site', start: 16, end: 29 };
  const evGallery = { messageId: 'm1', quote: 'a separate gallery page', start: 48, end: 71 };
  const fields = makeFields({
    deliverable: { status: 'unclear', value: 'bakery website', evidence: [evOnePage] },
    pages: { status: 'unclear', value: 'one-page site, separate gallery page', evidence: [evOnePage, evGallery] },
    deadline: { status: 'missing', value: '' },
  });
  const conflicts = [
    {
      id: 'c1',
      fieldKeys: ['deliverable', 'pages'],
      explanation: 'Conflict',
      a: evOnePage,
      b: evGallery,
      question: 'One-page or separate pages?',
      status: 'open',
      previousFieldStates: {
        deliverable: { status: 'confirmed', value: 'bakery website', evidence: [evOnePage], history: [] },
        pages: { status: 'unclear', value: 'one-page site, separate gallery page', evidence: [evOnePage, evGallery], history: [] },
      },
    },
  ];
  const brief = {
    messages: msgs,
    fields,
    conflicts,
    questions: [
      { key: 'pages', text: 'One-page or separate pages?', reason: 'Conflict', score: 0.48, risk: 'low', resolved: false },
      { key: 'deadline', text: 'Custom deadline question?', reason: 'Missing', score: 0.9, risk: 'high', resolved: true },
    ],
  };

  for (const choice of ['first', 'second', 'dismissed']) {
    const decided = resolveConflict(brief, 'c1', choice, DEFAULT_SETTINGS);
    const dq = decided.questions.find((q) => q.key === 'deadline');
    assert.equal(dq.resolved, true, `deadline should stay resolved after ${choice}`);
    assert.equal(dq.text, 'Custom deadline question?');
    const undone = resolveConflict(decided, 'c1', 'open', DEFAULT_SETTINGS);
    const uq = undone.questions.find((q) => q.key === 'deadline');
    assert.equal(uq.resolved, true, `deadline should stay resolved after undo from ${choice}`);
    assert.equal(uq.text, 'Custom deadline question?');
  }
});
