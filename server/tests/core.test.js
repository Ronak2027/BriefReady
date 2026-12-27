process.env.MONGODB_URI ??= 'x';
process.env.JWT_SECRET ??= 'x';
process.env.GEMINI_API_KEY ??= 'x';
import test from 'node:test';
import assert from 'node:assert/strict';
const { verifyQuote, verifyFields, rankQuestions, scanVague, applyStatusRules, isEmptyBrief, buildBriefTitle } = await import('../src/services/core.js');
const { DEFAULT_SETTINGS, FIELD_LABELS, FIELD_KEYS } = await import('../src/config/index.js');

const text = 'I need a “modern”  e-commerce website\nquickly.';

test('verifier finds exact, curly-quote, spacing and case differences', () => {
  assert.equal(verifyQuote(text, 'MODERN" e-commerce')?.exact, 'modern”  e-commerce');
  assert.equal(verifyQuote(text, 'website quickly')?.exact, 'website\nquickly');
  assert.equal(verifyQuote(text, 'invented words'), null);
});

test('made-up quote is demoted to missing', () => {
  const f = verifyFields(text, [{ key: 'deadline', status: 'confirmed', value: '5 May', quote: 'due 5 May', vagueTerms: [] }], []);
  const b = f.find((x) => x.key === 'deadline');
  assert.equal(b.status, 'missing');
  assert.equal(b.demoted, true);
});

test('ranking orders by weight x factor and never pads', () => {
  const fields = [
    { key: 'deliverable', status: 'confirmed' },
    { key: 'content', status: 'missing' },
    { key: 'deadline', status: 'unclear' },
    { key: 'style', status: 'unclear' },
  ];
  const q = rankQuestions(fields, [], DEFAULT_SETTINGS, FIELD_LABELS);
  assert.deepEqual(q.map((x) => x.key), ['deadline', 'content', 'style']);
  assert.equal(q[0].risk, 'medium');
  assert.equal(q[1].score, 0.7);
  assert.equal(q[1].risk, 'medium');
  assert.equal(q[0].score, 0.72);
  assert.equal(q[2].risk, 'low');
});

test('vague scan respects word boundaries', () => {
  const s = scanVague('A modern, Modernist site ASAP', [{ term: 'modern' }, { term: 'asap' }]);
  assert.deepEqual(s.map((x) => x.term), ['modern', 'asap']);
});

test('1.2 applyStatusRules lowers non-date deadlines and keeps real calendar dates', () => {
  for (const bad of ['Delivery in 6 weeks', 'ASAP', 'soon', 'by end of next month']) {
    const out = applyStatusRules({ key: 'deadline', status: 'confirmed', value: bad, quote: bad });
    assert.equal(out.status, 'unclear', `Expected "${bad}" to be unclear`);
  }
  for (const good of ['15 March', 'March 15, 2027', '15/03/2027', '2027-03-15']) {
    const out = applyStatusRules({ key: 'deadline', status: 'confirmed', value: good, quote: `Due ${good}` });
    assert.equal(out.status, 'confirmed', `Expected "${good}" to stay confirmed`);
  }
  // Never raises unclear -> confirmed
  assert.equal(applyStatusRules({ key: 'deadline', status: 'unclear', value: '15 March', quote: '15 March' }).status, 'unclear');
});

test('1.2 applyStatusRules enforces feature providers, pages count/names, and non-empty confirmed values', () => {
  assert.equal(applyStatusRules({ key: 'features', status: 'confirmed', value: 'Payment integration', quote: 'payment integration' }).status, 'unclear');
  assert.equal(applyStatusRules({ key: 'features', status: 'confirmed', value: 'Razorpay payment', quote: 'Razorpay payment integration' }).status, 'confirmed');
  assert.equal(applyStatusRules({ key: 'features', status: 'confirmed', value: 'Social login', quote: 'social login' }).status, 'unclear');
  assert.equal(applyStatusRules({ key: 'features', status: 'confirmed', value: 'Google login', quote: 'Google social login' }).status, 'confirmed');

  assert.equal(applyStatusRules({ key: 'pages', status: 'confirmed', value: 'Some pages', quote: 'some pages' }).status, 'unclear');
  assert.equal(applyStatusRules({ key: 'pages', status: 'confirmed', value: '5 pages', quote: '5 pages' }).status, 'confirmed');
  assert.equal(applyStatusRules({ key: 'pages', status: 'confirmed', value: 'Home, About, Contact', quote: 'Home, About and Contact' }).status, 'confirmed');

  assert.equal(applyStatusRules({ key: 'deliverable', status: 'confirmed', value: '   ', quote: 'website' }).status, 'unclear');
});

test('1.2 lowered deadline generates a question asking for the exact date', () => {
  const sample = 'Need an internal dashboard. Delivery in 6 weeks.';
  const fields = verifyFields(sample, [{ key: 'deadline', status: 'confirmed', value: '6 weeks', quote: 'Delivery in 6 weeks', vagueTerms: [] }], []);
  const dl = fields.find((f) => f.key === 'deadline');
  assert.equal(dl.status, 'unclear');
  const qs = rankQuestions(fields, [], DEFAULT_SETTINGS, FIELD_LABELS);
  const dlQ = qs.find((q) => q.key === 'deadline');
  assert.ok(dlQ);
  assert.match(dlQ.text, /date/i);
});

test('1.3 confirmed field cannot have empty value via applyStatusRules', () => {
  const out = applyStatusRules({ key: 'style', status: 'confirmed', value: '', quote: 'clean' });
  assert.notEqual(out.status, 'confirmed');
});

test('1.5 isEmptyBrief detects all-missing junk briefs but allows short real requests', () => {
  const allMissing = FIELD_KEYS.map((key) => ({ key, status: 'missing', value: '', quote: null }));
  assert.equal(isEmptyBrief(allMissing), true);

  const shortReal = FIELD_KEYS.map((key) =>
    key === 'deliverable' ? { key, status: 'unclear', value: 'A website', quote: 'Build a website' } : { key, status: 'missing', value: '', quote: null },
  );
  assert.equal(isEmptyBrief(shortReal), false);
});

test('1.6 buildBriefTitle prefers deliverable, skips From/Date lines, and cuts at word boundary', () => {
  const withDeliv = [{ key: 'deliverable', status: 'confirmed', value: 'E-commerce website for clothing brand' }];
  assert.equal(buildBriefTitle('From: client@example.com\nDate: Today\nBuild something', withDeliv), 'E-commerce website for clothing brand');

  const noDeliv = [{ key: 'deliverable', status: 'missing', value: '' }];
  const email = 'From: Sarah <sarah@acme.com>\nDate: Mon, 12 Jan 2027\nWe need an internal analytics portal for regional sales managers. It should be fast.';
  const title = buildBriefTitle(email, noDeliv, 40);
  assert.equal(title.startsWith('From:'), false);
  assert.equal(title.startsWith('Date:'), false);
  assert.equal(title, 'We need an internal analytics portal');
});

test('Gap 4 applyStatusRules handles edge-case phrases without false positives or negatives', () => {
  assert.equal(applyStatusRules({ key: 'features', status: 'confirmed', value: 'Contact email is a@b.com', quote: 'contact email is a@b.com' }).status, 'confirmed');
  assert.equal(applyStatusRules({ key: 'features', status: 'confirmed', value: 'Site map page', quote: 'site map page' }).status, 'confirmed');
  assert.equal(applyStatusRules({ key: 'features', status: 'confirmed', value: 'Pay by Razorpay', quote: 'pay by Razorpay' }).status, 'confirmed');
  assert.equal(applyStatusRules({ key: 'features', status: 'confirmed', value: 'Payment integration', quote: 'payment integration' }).status, 'unclear');

  assert.equal(applyStatusRules({ key: 'deadline', status: 'confirmed', value: '5 Jan', quote: 'launch on 5 Jan' }).status, 'confirmed');
  assert.equal(applyStatusRules({ key: 'deadline', status: 'confirmed', value: '05/01/2027', quote: '05/01/2027' }).status, 'confirmed');
  assert.equal(applyStatusRules({ key: 'deadline', status: 'confirmed', value: 'in 6 weeks', quote: 'in 6 weeks' }).status, 'unclear');
  assert.equal(applyStatusRules({ key: 'deadline', status: 'confirmed', value: 'May be ready soon', quote: 'May be ready soon' }).status, 'unclear');

  assert.equal(applyStatusRules({ key: 'pages', status: 'confirmed', value: 'Home and about pages', quote: 'home and about pages' }).status, 'confirmed');
  assert.equal(applyStatusRules({ key: 'pages', status: 'confirmed', value: 'A few pages', quote: 'a few pages' }).status, 'unclear');
});
