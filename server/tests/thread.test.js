process.env.MONGODB_URI ??= 'x';
process.env.JWT_SECRET ??= 'x';
process.env.GEMINI_API_KEY ??= 'x';
import test from 'node:test';
import assert from 'node:assert/strict';

const { parseThread, parseClearDate } = await import('../src/services/thread.js');
const { verifyThreadFields, normaliseBrief } = await import('../src/services/core.js');
const { FIELD_KEYS } = await import('../src/config/index.js');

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
