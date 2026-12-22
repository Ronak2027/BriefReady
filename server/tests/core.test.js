process.env.MONGODB_URI ??= 'x';
process.env.JWT_SECRET ??= 'x';
process.env.GEMINI_API_KEY ??= 'x';
import test from 'node:test';
import assert from 'node:assert/strict';
const { verifyQuote, verifyFields, rankQuestions, scanVague } = await import('../src/services/core.js');
const { DEFAULT_SETTINGS, FIELD_LABELS } = await import('../src/config/index.js');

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
