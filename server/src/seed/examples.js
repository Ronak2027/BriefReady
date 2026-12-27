import { DEFAULT_SETTINGS } from '../config/index.js';
import { Brief } from '../models/index.js';
import {
  applyConflictEffects,
  countStatuses,
  getLexicon,
  scanVague,
  verifyConflicts,
  verifyQuote,
  verifyThreadFields,
} from '../services/core.js';

function buildExample({ title, messages, rawFields, rawConflicts = [], modelQuestions = [], lexicon }) {
  const msgMap = new Map(messages.map((m) => [m.id, m]));
  const vagueSpansByMsg = Object.fromEntries(messages.map((m) => [m.id, scanVague(m.text, lexicon)]));

  // Verify history quotes using verifyQuote so start/end are always exact
  const fieldsWithVerifiedHistory = rawFields.map((f) => ({
    ...f,
    history: (f.history || []).map((h) => ({
      ...h,
      evidence: (h.evidence || [])
        .map((ev) => {
          const msg = msgMap.get(ev.messageId);
          const hit = msg ? verifyQuote(msg.text, ev.quote) : null;
          return hit ? { messageId: ev.messageId, quote: hit.exact, start: hit.start, end: hit.end } : null;
        })
        .filter(Boolean),
    })),
  }));

  const verifiedFields = verifyThreadFields(messages, fieldsWithVerifiedHistory, vagueSpansByMsg);
  const verifiedConflicts = verifyConflicts(messages, rawConflicts, verifiedFields);
  const applied = applyConflictEffects(verifiedFields, verifiedConflicts, modelQuestions, DEFAULT_SETTINGS);

  return {
    title,
    requestText: messages.map((m) => (messages.length > 1 ? `From: ${m.sender}\nDate: ${m.sentAt || ''}\n${m.text}` : m.text)).join('\n\n'),
    messages,
    fields: applied.fields,
    conflicts: applied.conflicts,
    questions: applied.questions,
    counts: countStatuses(applied.fields),
    vagueSpansByMsg,
    model: 'seeded-example',
    isExample: true,
    lastSnapshot: null,
  };
}

export async function buildDemoExampleBriefs(lexiconArg = null) {
  const lexicon = lexiconArg || (await getLexicon());

  const bakery = buildExample({
    title: '[Example] Bakery website (Email thread & Contradiction)',
    lexicon,
    messages: [
      {
        id: 'm1',
        order: 0,
        sender: 'Client',
        role: 'client',
        sentAt: '2 Dec 2026',
        kind: 'request',
        text: 'I want a simple one-page site for my bakery. It should have a shop, a blog, customer login, table booking and a separate gallery page. Launch on 15 January 2027. We will send the photos.',
      },
      {
        id: 'm2',
        order: 1,
        sender: 'Client',
        role: 'client',
        sentAt: '5 Dec 2026',
        kind: 'reply',
        text: 'Actually make the launch 30 January 2027. Payments through Razorpay. Also you should provide all the photos.',
      },
    ],
    rawFields: [
      {
        key: 'deliverable',
        status: 'confirmed',
        value: 'Bakery website',
        evidence: [{ messageId: 'm1', quote: 'a simple one-page site for my bakery' }],
      },
      {
        key: 'style',
        status: 'unclear',
        value: 'Simple',
        evidence: [{ messageId: 'm1', quote: 'simple one-page site' }],
      },
      {
        key: 'deadline',
        status: 'confirmed',
        value: '30 January 2027',
        evidence: [{ messageId: 'm2', quote: 'make the launch 30 January 2027' }],
        history: [{ value: '15 January 2027', status: 'confirmed', evidence: [{ messageId: 'm1', quote: 'Launch on 15 January 2027' }] }],
      },
      {
        key: 'pages',
        status: 'confirmed',
        value: 'One-page site, shop, blog, separate gallery page',
        evidence: [
          { messageId: 'm1', quote: 'a simple one-page site for my bakery' },
          { messageId: 'm1', quote: 'a separate gallery page' },
        ],
      },
      {
        key: 'features',
        status: 'confirmed',
        value: 'Shop, blog, customer login, table booking, Razorpay payments',
        evidence: [
          { messageId: 'm1', quote: 'a shop, a blog, customer login, table booking' },
          { messageId: 'm2', quote: 'Payments through Razorpay' },
        ],
      },
      {
        key: 'content',
        status: 'confirmed',
        value: 'Freelancer provides all photos',
        evidence: [{ messageId: 'm2', quote: 'you should provide all the photos' }],
        history: [{ value: 'Client sends photos', status: 'confirmed', evidence: [{ messageId: 'm1', quote: 'We will send the photos' }] }],
      },
      { key: 'responsibilities', status: 'missing', value: '', evidence: [] },
      { key: 'done', status: 'missing', value: '', evidence: [] },
    ],
    rawConflicts: [
      {
        fieldKeys: ['deliverable', 'pages'],
        explanation: 'The request mentions a one-page site while also listing a separate gallery page.',
        a: { messageId: 'm1', quote: 'a simple one-page site for my bakery' },
        b: { messageId: 'm1', quote: 'a separate gallery page' },
        question: 'Should this be a single one-page site with sections, or a multi-page website with separate pages?',
      },
    ],
    modelQuestions: [
      { key: 'done', text: 'What needs to be working and signed off for you to consider this project complete?', reason: 'Definition of Done is not mentioned in the request.' },
      { key: 'responsibilities', text: 'Who will handle hosting, domain setup, and ongoing maintenance after launch?', reason: 'Responsibilities is not mentioned in the request.' },
    ],
  });

  const restaurant = buildExample({
    title: '[Example] Restaurant landing page (Simple request)',
    lexicon,
    messages: [
      {
        id: 'm1',
        order: 0,
        sender: 'Client',
        role: 'client',
        sentAt: null,
        kind: 'request',
        text: 'Hi, can you make a website for my restaurant? Customers should see the menu and book a table. Make it look professional, we have our logo already. Need it soon.',
      },
    ],
    rawFields: [
      {
        key: 'deliverable',
        status: 'confirmed',
        value: 'Restaurant website',
        evidence: [{ messageId: 'm1', quote: 'make a website for my restaurant' }],
      },
      {
        key: 'style',
        status: 'unclear',
        value: 'Professional',
        evidence: [{ messageId: 'm1', quote: 'Make it look professional' }],
      },
      {
        key: 'deadline',
        status: 'unclear',
        value: 'Soon',
        evidence: [{ messageId: 'm1', quote: 'Need it soon' }],
      },
      { key: 'pages', status: 'missing', value: '', evidence: [] },
      {
        key: 'features',
        status: 'confirmed',
        value: 'Menu display and table booking',
        evidence: [{ messageId: 'm1', quote: 'see the menu and book a table' }],
      },
      {
        key: 'content',
        status: 'unclear',
        value: 'Client has logo; other copy/photos not specified',
        evidence: [{ messageId: 'm1', quote: 'we have our logo already' }],
      },
      { key: 'responsibilities', status: 'missing', value: '', evidence: [] },
      { key: 'done', status: 'missing', value: '', evidence: [] },
    ],
    modelQuestions: [
      { key: 'done', text: 'How will we verify the menu and table booking are ready for launch?', reason: 'Definition of Done is not mentioned.' },
      { key: 'deadline', text: 'What exact calendar date do you need this delivered by?', reason: '"Soon" is not a calendar date.' },
      { key: 'pages', text: 'Which pages or sections do you need (e.g. Home, Menu, Reservations, Contact)?', reason: 'Pages is not mentioned.' },
    ],
  });

  return [bakery, restaurant];
}

export async function seedDemoExamples(demoUser, lexiconArg = null) {
  const examples = await buildDemoExampleBriefs(lexiconArg);
  const saved = [];
  for (const ex of examples) {
    const existing = await Brief.findOne({
      userId: demoUser._id,
      $or: [{ title: ex.title }, { model: 'seeded-example', requestText: ex.requestText }],
    });
    if (existing) {
      Object.assign(existing, ex);
      await existing.save();
      saved.push(existing);
    } else {
      saved.push(await Brief.create({ userId: demoUser._id, ...ex }));
    }
  }
  return saved;
}
