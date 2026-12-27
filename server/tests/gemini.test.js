process.env.MONGODB_URI ??= 'x';
process.env.JWT_SECRET ??= 'x';
process.env.GEMINI_API_KEY ??= 'x';
import test from 'node:test';
import assert from 'node:assert/strict';

const { generateBrief } = await import('../src/services/gemini.js');
const { FIELD_KEYS } = await import('../src/config/index.js');

const validPayload = JSON.stringify({
  fields: FIELD_KEYS.map((key) => ({
    key,
    status: key === 'deliverable' ? 'confirmed' : 'missing',
    value: key === 'deliverable' ? 'Website' : '',
    evidence: key === 'deliverable' ? [{ messageId: 'm1', quote: 'Build a website' }] : [],
    history: [],
    vagueTerms: [],
  })),
  questions: FIELD_KEYS.filter((k) => k !== 'deliverable').map((key) => ({
    key,
    text: `Question for ${key}?`,
    reason: `Need ${key}`,
  })),
  conflicts: [],
});

test('Gap 3 generateBrief enforces <50s budget on mocked slow responses', async (t) => {
  const timeouts = [];
  // Use mock timers on Date/setTimeout or verify attemptTimeout caps within 45s budget
  let now = 1_000_000;
  t.mock.method(Date, 'now', () => now);

  await assert.rejects(
    () =>
      generateBrief('Build a website', {
        sleepMs: 0,
        callFn: async (_contents, timeoutMs) => {
          timeouts.push(timeoutMs);
          now += timeoutMs; // simulate the full attempt timing out
          throw new Error('GEMINI_TIMEOUT');
        },
      }),
    (err) => err.code === 'AI_UNAVAILABLE',
  );

  assert.equal(timeouts.length, 2);
  assert.ok(timeouts[0] <= 22_000, `First attempt timeout (${timeouts[0]}) should be <= 22000ms`);
  assert.ok(timeouts[0] + timeouts[1] <= 45_000, `Total timeout (${timeouts[0] + timeouts[1]}) should be <= 45000ms`);
});

test('Gap 3 generateBrief retries after transient failure and succeeds', async () => {
  let calls = 0;
  const result = await generateBrief('Build a website', {
    sleepMs: 1,
    callFn: async () => {
      calls++;
      if (calls === 1) {
        const err = new Error('Temporary 503');
        err.status = 503;
        throw err;
      }
      return validPayload;
    },
  });

  assert.equal(calls, 2);
  assert.equal(result.fields.length, 8);
  assert.equal(result.fields.find((f) => f.key === 'deliverable')?.value, 'Website');
});
