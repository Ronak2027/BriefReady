process.env.MONGODB_URI ??= 'x';
process.env.JWT_SECRET ??= 'x';
process.env.GEMINI_API_KEY ??= 'x';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { parseThread, parseClearDate } = await import('../src/services/thread.js');
const { verifyThreadFields, normaliseBrief, applyStatusRules, rankQuestions } = await import('../src/services/core.js');
const { DEFAULT_SETTINGS, FIELD_KEYS, FIELD_LABELS } = await import('../src/config/index.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BAKERY_THREAD = `From: Client
Date: 2 Dec 2026
I want a simple one-page site for my bakery. It should have a shop, a blog, customer login, table booking and a separate gallery page. Launch on 15 January 2027. We will send the photos.

From: Client
Date: 5 Dec 2026
Actually make the launch 30 January 2027. Payments through Razorpay. Also you should provide all the photos.`;

test('2.2 thread parser handles header blocks, Original Message, On-wrote, WhatsApp, and plain single message', () => {
  // Header blocks
  const h = parseThread(BAKERY_THREAD);
  assert.equal(h.length, 2);
  assert.equal(h[0].sentAt, '2 Dec 2026');
  assert.equal(h[1].sentAt, '5 Dec 2026');

  // -----Original Message-----
  const orig = parseThread(`Sounds good, launch 30 Jan.\n\n-----Original Message-----\nFrom: Client\nSent: 2 Dec 2026\nNeed a bakery site.`);
  assert.equal(orig.length, 2);

  // On <date>, <name> wrote: with > quoted lines
  const onWrote = parseThread(`Please add Razorpay.\n\nOn 2 Dec 2026, Alice wrote:\n> I need a bakery website.`);
  assert.equal(onWrote.length, 2);
  assert.equal(onWrote[0].sender, 'Alice');
  assert.equal(onWrote[1].text, 'Please add Razorpay.');

  // WhatsApp bracket & dash formats
  const wa1 = parseThread(`[12/12/26, 10:05 AM] Client: Need a bakery site\n[12/12/26, 10:07 AM] Me: What is your deadline?`);
  assert.equal(wa1.length, 2);
  assert.equal(wa1[0].role, 'client');
  assert.equal(wa1[1].role, 'me');

  const wa2 = parseThread(`05/12/2026, 10:05 - Client: First msg\n06/12/2026, 11:00 - Client: Second msg`);
  assert.equal(wa2.length, 2);
  assert.equal(parseClearDate('05/12/2026'), Date.UTC(2026, 11, 5)); // DD/MM/YYYY -> Dec 5

  // Single plain message stays 1 message
  const single = parseThread('Build a modern e-commerce website.');
  assert.equal(single.length, 1);
  assert.equal(single[0].id, 'm1');
});

test('2.2 thread parser removes repeated quoted copies, sorts newest-first when dates are clear, and keeps order when unclear', () => {
  const repeated = parseThread(`From: Client\nDate: 5 Dec 2026\nActually make it 30 Jan.\n\nI need a bakery website with a shop and blog.\n\nFrom: Client\nDate: 2 Dec 2026\nI need a bakery website with a shop and blog.`);
  assert.equal(repeated.length, 2);
  // Sorted oldest first (2 Dec -> m1, 5 Dec -> m2)
  assert.equal(repeated[0].sentAt, '2 Dec 2026');
  assert.equal(repeated[1].sentAt, '5 Dec 2026');
  assert.equal(repeated[1].text, 'Actually make it 30 Jan.');

  // Unclear date keeps pasted order
  const unclear = parseThread(`From: Client\nDate: Tuesday\nSecond pasted first.\n\nFrom: Client\nDate: 2 Dec 2026\nFirst pasted second.`);
  assert.equal(unclear[0].text, 'Second pasted first.');
  assert.equal(unclear[1].text, 'First pasted second.');
});

test('2.4 verifyThreadFields drops cross-message quotes and me-message evidence, and enforces latest client message wins', () => {
  const msgs = [
    { id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: '2 Dec 2026', kind: 'request', text: 'I want a simple one-page site for my bakery. Launch on 15 January 2027. We will send the photos.' },
    { id: 'm2', order: 1, sender: 'Me', role: 'me', sentAt: '3 Dec 2026', kind: 'reply', text: 'I can do a dark blue theme and host it on Vercel.' },
    { id: 'm3', order: 2, sender: 'Client', role: 'client', sentAt: '5 Dec 2026', kind: 'reply', text: 'Actually make the launch 30 January 2027. Payments through Razorpay. Also you should provide all the photos.' },
  ];

  const modelFields = FIELD_KEYS.map((key) => {
    if (key === 'style') {
      // Evidence from "me" message -> must be dropped & field demoted to missing
      return { key, status: 'confirmed', value: 'Dark blue theme', evidence: [{ messageId: 'm2', quote: 'dark blue theme' }], history: [], vagueTerms: [] };
    }
    if (key === 'pages') {
      // Quote exists only in m1, but attributed to m3 -> must be dropped & demoted
      return { key, status: 'confirmed', value: 'One-page site', evidence: [{ messageId: 'm3', quote: 'one-page site' }], history: [], vagueTerms: [] };
    }
    if (key === 'deadline') {
      // Even if model puts earlier m1 as main and later m3 in history, code must swap so latest m3 wins
      return {
        key,
        status: 'confirmed',
        value: '15 January 2027',
        evidence: [{ messageId: 'm1', quote: 'Launch on 15 January 2027' }],
        history: [{ value: '30 January 2027', status: 'confirmed', evidence: [{ messageId: 'm3', quote: 'launch 30 January 2027' }] }],
        vagueTerms: [],
      };
    }
    if (key === 'content') {
      return {
        key,
        status: 'confirmed',
        value: 'Freelancer provides all photos',
        evidence: [{ messageId: 'm3', quote: 'you should provide all the photos' }],
        history: [{ value: 'Client sends photos', status: 'confirmed', evidence: [{ messageId: 'm1', quote: 'We will send the photos' }] }],
        vagueTerms: [],
      };
    }
    if (key === 'features') {
      return { key, status: 'confirmed', value: 'Razorpay payments', evidence: [{ messageId: 'm3', quote: 'Payments through Razorpay' }], history: [], vagueTerms: [] };
    }
    return { key, status: 'missing', value: '', evidence: [], history: [], vagueTerms: [] };
  });

  const verified = verifyThreadFields(msgs, modelFields);
  assert.equal(verified.find((f) => f.key === 'style').status, 'missing');
  assert.equal(verified.find((f) => f.key === 'pages').status, 'missing');

  const dl = verified.find((f) => f.key === 'deadline');
  assert.equal(dl.value, '30 January 2027');
  assert.equal(dl.evidence[0].messageId, 'm3');
  assert.equal(dl.history[0].value, '15 January 2027');
  assert.equal(dl.history[0].evidence[0].messageId, 'm1');

  const content = verified.find((f) => f.key === 'content');
  assert.equal(content.value, 'Freelancer provides all photos');
  assert.equal(content.history[0].value, 'Client sends photos');
});

test('2.1 normaliseBrief converts old single-quote brief into messages and evidence', () => {
  const oldBrief = {
    requestText: 'Build a bakery site by 15 March 2027.',
    fields: FIELD_KEYS.map((key) =>
      key === 'deliverable'
        ? { key, status: 'confirmed', value: 'Bakery site', quote: 'bakery site', start: 8, end: 19 }
        : { key, status: 'missing', value: '', quote: null },
    ),
  };
  const norm = normaliseBrief(oldBrief);
  assert.equal(norm.messages.length, 1);
  assert.equal(norm.messages[0].id, 'm1');
  const deliv = norm.fields.find((f) => f.key === 'deliverable');
  assert.equal(deliv.evidence.length, 1);
  assert.equal(deliv.evidence[0].messageId, 'm1');
  assert.equal(deliv.evidence[0].quote, 'bakery site');
});

test('P2-1 server and client thread.js copies are identical', () => {
  const srv = fs.readFileSync(path.resolve(__dirname, '../src/services/thread.js'), 'utf8').replace(/\r\n/g, '\n');
  const cli = fs.readFileSync(path.resolve(__dirname, '../../client/src/lib/thread.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(cli, srv);
});

test('P2-2 real email, Gmail nested, WhatsApp Android/iPhone/Web, Outlook, and URL/time cases', () => {
  // 2a
  const a = parseThread('Make it 30 January please.\n\nOn Mon, 5 Dec 2026 at 10:05, Amit Shah <amit@x.com> wrote:\n> Launch on 15 January.\n> We need a shop.');
  assert.equal(a.length, 2);
  assert.equal(a[0].sender, 'Amit Shah');
  assert.equal(a[0].text, 'Launch on 15 January.\nWe need a shop.');
  assert.equal(a[1].text, 'Make it 30 January please.');

  // 2b (no comma before name + wrapped wrote:)
  const b1 = parseThread('Make it 30 January please.\n\nOn Mon, Dec 5, 2026 at 10:05 AM Amit Shah <amit@x.com> wrote:\n\n> Launch on 15 January.');
  assert.equal(b1.length, 2);
  assert.equal(b1[0].sender, 'Amit Shah');
  assert.equal(b1[1].text, 'Make it 30 January please.');

  const b2 = parseThread('Make it 30 January please.\n\nOn Mon, Dec 5, 2026 at 10:05 AM Amit Shah <amit@x.com>\nwrote:\n> Launch on 15 January.');
  assert.equal(b2.length, 2);
  assert.equal(b2[0].sender, 'Amit Shah');

  // 2c (3 nested Gmail replies, oldest first)
  const c = parseThread(
    'Sounds good, 30 Jan it is.\n\nOn 5 Dec 2026, Client wrote:\n> Can we move launch to 30 Jan?\n>\n> On 2 Dec 2026, Alice wrote:\n>> Initial request for bakery site.',
  );
  assert.equal(c.length, 3);
  assert.equal(c[0].sender, 'Alice');
  assert.equal(c[0].text, 'Initial request for bakery site.');
  assert.equal(c[1].sender, 'Client');
  assert.equal(c[1].text, 'Can we move launch to 30 Jan?');
  assert.equal(c[2].text, 'Sounds good, 30 Jan it is.');

  // 2d (WhatsApp Android ignoring system line)
  const d = parseThread('12/12/2026, 10:05 - Messages and calls are end-to-end encrypted.\n12/12/2026, 10:06 - Amit: Need a site\n12/12/2026, 10:07 - Me: Sure');
  assert.equal(d.length, 2);
  assert.equal(d[0].sender, 'Amit');
  assert.equal(d[1].role, 'me');

  // 2e (WhatsApp iPhone invisible U+200E and U+202F)
  const e = parseThread('\u200E[12/12/26, 10:05\u202FAM] Amit: Need a site\n\u200E[12/12/26, 10:06\u202FPM] Me: Got it');
  assert.equal(e.length, 2);
  assert.equal(e[0].sender, 'Amit');

  // 2f (WhatsApp Web copy)
  const f = parseThread('[10:05, 12/12/2026] Amit: Need a site\n[10:06, 12/12/2026] Me: Got it');
  assert.equal(f.length, 2);
  assert.equal(f[0].sender, 'Amit');

  // 2g (Outlook: undated top reply must be LAST)
  const g = parseThread('Sounds good, let us start.\n\nFrom: Amit\nSent: 2 Dec 2026\nTo: Me\nSubject: Bakery\nNeed a bakery site.');
  assert.equal(g.length, 2);
  assert.equal(g[0].sender, 'Amit');
  assert.equal(g[1].text, 'Sounds good, let us start.');

  // URL and time must not split
  const urlTime = parseThread('Check https://example.com:8080/test at 10:30 AM tomorrow.');
  assert.equal(urlTime.length, 1);
});

test('P2-3 verifyThreadFields handles multi-message deadline history, conflicting dates, and all-evidence applyStatusRules', () => {
  // 3a: deadline evidence from both m1 and m2 -> newest wins, older moves to history
  const msgs = [
    { id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: '2 Dec 2026', kind: 'request', text: 'Launch on 15 January 2027.' },
    { id: 'm2', order: 1, sender: 'Client', role: 'client', sentAt: '5 Dec 2026', kind: 'reply', text: 'Make it 30 January 2027.' },
  ];
  const f3a = verifyThreadFields(
    msgs,
    FIELD_KEYS.map((key) =>
      key === 'deadline'
        ? {
            key,
            status: 'confirmed',
            value: '15 January 2027',
            evidence: [
              { messageId: 'm1', quote: 'Launch on 15 January 2027' },
              { messageId: 'm2', quote: 'Make it 30 January 2027' },
            ],
            history: [],
            vagueTerms: [],
          }
        : { key, status: 'missing', value: '', evidence: [], history: [], vagueTerms: [] },
    ),
  );
  const dl3a = f3a.find((f) => f.key === 'deadline');
  assert.equal(dl3a.status, 'confirmed');
  assert.equal(dl3a.value, '30 January 2027');
  assert.equal(dl3a.evidence[0].messageId, 'm2');
  assert.equal(dl3a.history[0].value, '15 January 2027');

  // 3b: deadline uses older m1 while later m2 has conflicting date with deadline cue -> Unclear + question naming both
  const f3b = verifyThreadFields(
    msgs,
    FIELD_KEYS.map((key) =>
      key === 'deadline'
        ? {
            key,
            status: 'confirmed',
            value: '15 January 2027',
            evidence: [{ messageId: 'm1', quote: 'Launch on 15 January 2027' }],
            history: [],
            vagueTerms: [],
          }
        : { key, status: 'missing', value: '', evidence: [], history: [], vagueTerms: [] },
    ),
  );
  const dl3b = f3b.find((f) => f.key === 'deadline');
  assert.equal(dl3b.status, 'unclear');
  const qs3b = rankQuestions(f3b, [], DEFAULT_SETTINGS, FIELD_LABELS);
  const qDl = qs3b.find((q) => q.key === 'deadline');
  assert.ok(qDl);
  assert.ok(qDl.text.includes('15 January 2027') && qDl.text.includes('30 January 2027'));

  // 3c: applyStatusRules checks ALL evidence quotes, not just the first
  const ruled = applyStatusRules({
    key: 'features',
    status: 'confirmed',
    value: 'Razorpay and analytics',
    quote: 'Razorpay',
    evidence: [
      { messageId: 'm1', quote: 'Razorpay' },
      { messageId: 'm2', quote: 'analytics' },
    ],
  });
  assert.equal(ruled.status, 'unclear');
});

test('P3-pre Fixes A, B, C, D: additions keep multi-message evidence, same date in two formats is not a conflict, Forwarded separator, trailing comma', () => {
  // Fix A: additions across 2 messages keep both quotes in evidence and empty history
  const msgsA = [
    { id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: '2 Dec 2026', kind: 'request', text: 'I need customer login and a photo gallery.' },
    { id: 'm2', order: 1, sender: 'Client', role: 'client', sentAt: '5 Dec 2026', kind: 'reply', text: 'Payments through Razorpay too.' },
  ];
  const fA = verifyThreadFields(
    msgsA,
    FIELD_KEYS.map((key) =>
      key === 'features'
        ? {
            key,
            status: 'confirmed',
            value: 'Customer login, photo gallery, Razorpay payments',
            evidence: [
              { messageId: 'm1', quote: 'customer login and a photo gallery' },
              { messageId: 'm2', quote: 'Payments through Razorpay' },
            ],
            history: [],
            vagueTerms: [],
          }
        : { key, status: 'missing', value: '', evidence: [], history: [], vagueTerms: [] },
    ),
  );
  const featA = fA.find((f) => f.key === 'features');
  assert.equal(featA.status, 'confirmed');
  assert.equal(featA.evidence.length, 2);
  assert.equal(featA.history.length, 0);

  // Fix A2: when replaced in history, old quote must not stay in current evidence
  const fA2 = verifyThreadFields(
    [
      { id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: '2 Dec 2026', kind: 'request', text: 'We will send the photos.' },
      { id: 'm2', order: 1, sender: 'Client', role: 'client', sentAt: '5 Dec 2026', kind: 'reply', text: 'Actually you should provide all the photos.' },
    ],
    FIELD_KEYS.map((key) =>
      key === 'content'
        ? {
            key,
            status: 'confirmed',
            value: 'Freelancer provides all photos',
            evidence: [
              { messageId: 'm1', quote: 'We will send the photos' },
              { messageId: 'm2', quote: 'you should provide all the photos' },
            ],
            history: [{ value: 'Client sends photos', status: 'confirmed', evidence: [{ messageId: 'm1', quote: 'We will send the photos' }] }],
            vagueTerms: [],
          }
        : { key, status: 'missing', value: '', evidence: [], history: [], vagueTerms: [] },
    ),
  );
  const contA2 = fA2.find((f) => f.key === 'content');
  assert.equal(contA2.evidence.length, 1);
  assert.equal(contA2.evidence[0].messageId, 'm2');

  // Fix B: "15 January 2027" and "15/01/2027" are the same date -> NOT a conflict
  const fB = verifyThreadFields(
    [
      { id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: '2 Dec 2026', kind: 'request', text: 'Launch on 15 January 2027.' },
      { id: 'm2', order: 1, sender: 'Client', role: 'client', sentAt: '5 Dec 2026', kind: 'reply', text: 'Confirming launch 15/01/2027.' },
    ],
    FIELD_KEYS.map((key) =>
      key === 'deadline'
        ? { key, status: 'confirmed', value: '15 January 2027', evidence: [{ messageId: 'm1', quote: 'Launch on 15 January 2027' }], history: [], vagueTerms: [] }
        : { key, status: 'missing', value: '', evidence: [], history: [], vagueTerms: [] },
    ),
  );
  assert.equal(fB.find((f) => f.key === 'deadline').status, 'confirmed');

  // Fix C: Forwarded message separator is not treated as a separate message
  const fwd = parseThread('---------- Forwarded message ---------\nFrom: Amit\nDate: 2 Dec 2026\nNeed a bakery site.\n\nFrom: Amit\nDate: 5 Dec 2026\nAdd Razorpay.');
  assert.equal(fwd.length, 2);
  assert.equal(fwd.some((m) => /Forwarded message/i.test(m.text)), false);

  // Fix D: trailing comma stripped from sender name
  const comma = parseThread('Reply here.\n\nOn 5 Dec 2026, Amit Shah, wrote:\n> Initial request.');
  assert.equal(comma[0].sender, 'Amit Shah');
});
