import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { FIELD_KEYS, STATUSES } from '../src/config/index.js';
import { analyzeText } from '../src/services/analysis.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const datasetPath = path.join(__dirname, 'dataset.json');
const dataset = JSON.parse(fs.readFileSync(datasetPath, 'utf8'));

const missingLabels = dataset.some((item) =>
  FIELD_KEYS.some((k) => !STATUSES.includes(item.expectedStatuses?.[k])),
);

if (missingLabels) {
  console.error(
    'Refusing to report accuracy: expectedStatuses in server/eval/dataset.json has empty/unfilled labels.\n' +
      'Fill every field in expectedStatuses with "confirmed", "unclear", or "missing" before running evaluation.',
  );
  process.exit(1);
}

const mem = await MongoMemoryServer.create();
await mongoose.connect(mem.getUri('briefready-eval'));

try {
  let total = 0;
  let agreed = 0;
  let failedQuotes = 0;
  const perStatus = {
    confirmed: { total: 0, agreed: 0 },
    unclear: { total: 0, agreed: 0 },
    missing: { total: 0, agreed: 0 },
  };

  for (const item of dataset) {
    const res = await analyzeText(item.text);
    for (const f of res.fields) {
      const exp = item.expectedStatuses[f.key];
      total += 1;
      perStatus[exp].total += 1;
      if (f.status === exp) {
        agreed += 1;
        perStatus[exp].agreed += 1;
      }
      if (f.demoted) failedQuotes += 1;
    }
    console.log(`Evaluated ${item.id}: ${item.label}`);
  }

  console.log('\n--- Evaluation Summary ---');
  console.log(`Total agreement: ${agreed}/${total} (${((agreed / total) * 100).toFixed(1)}%)`);
  for (const s of STATUSES) {
    const { agreed: a, total: t } = perStatus[s];
    console.log(`  ${s}: ${a}/${t} (${t ? ((a / t) * 100).toFixed(1) : '0.0'}%)`);
  }
  console.log(`Quotes failed verification (demoted): ${failedQuotes}`);
} finally {
  await mongoose.disconnect();
  await mem.stop();
}
