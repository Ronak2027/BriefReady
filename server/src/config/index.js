import 'dotenv/config';

const required = ['MONGODB_URI', 'JWT_SECRET', 'GEMINI_API_KEY'];
const missing = required.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing required environment variables: ${missing.join(', ')}`);
  process.exit(1);
}

export const env = {
  port: Number(process.env.PORT) || 5000,
  isProd: process.env.NODE_ENV === 'production',
  mongoUri: process.env.MONGODB_URI,
  jwtSecret: process.env.JWT_SECRET,
  ipSalt: process.env.IP_HASH_SALT || 'dev-salt',
  geminiKey: process.env.GEMINI_API_KEY,
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  geminiTimeout: Number(process.env.GEMINI_TIMEOUT_MS) || 30000,
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  seedAdminEmail: process.env.SEED_ADMIN_EMAIL,
  seedAdminPassword: process.env.SEED_ADMIN_PASSWORD,
};

export const FIELD_KEYS = ['deliverable', 'style', 'deadline', 'pages', 'features', 'content', 'responsibilities', 'done'];
export const FIELD_LABELS = {
  deliverable: 'Deliverable',
  style: 'Design Style',
  deadline: 'Deadline',
  pages: 'Pages',
  features: 'Features',
  content: 'Content Owner',
  responsibilities: 'Responsibilities',
  done: 'Definition of Done',
};
export const STATUSES = ['confirmed', 'unclear', 'missing'];

export const DEFAULT_SETTINGS = {
  fieldWeights: { deliverable: 1.0, deadline: 0.9, done: 0.9, features: 0.8, content: 0.7, pages: 0.6, responsibilities: 0.6, style: 0.4 },
  statusFactors: { missing: 1, unclear: 0.8 },
  maxChars: 5000,
  guestAnalysesPerHour: 3,
  userAnalysesPerDay: 20,
  minQuestions: 5,
  maxQuestions: 7,
};

