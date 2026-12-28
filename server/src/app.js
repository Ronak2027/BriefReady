import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { env } from './config/index.js';
import { SampleRequest } from './models/index.js';
import { wrap, AppError } from './utils/index.js';
import { errorHandler, notFound, generalLimiter } from './middleware/index.js';
import authRoutes from './routes/auth.js';
import analyzeRoutes from './routes/analyze.js';
import briefRoutes from './routes/briefs.js';
import adminRoutes from './routes/admin.js';

const app = express();
app.set('trust proxy', 1);
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
      },
    },
  }),
);
app.use(compression());
app.use(cors({ origin: env.clientOrigin, credentials: true }));
app.use(express.json({ limit: '300kb' }));
app.use(cookieParser());

// reject non-JSON writes (basic CSRF hardening alongside SameSite=Lax)
app.use('/api', (req, _res, next) => {
  const hasBody = Number(req.headers['content-length'] || 0) > 0;
  if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) && hasBody && !req.is('application/json'))
    return next(new AppError(415, 'UNSUPPORTED', 'Send JSON.'));
  next();
});
app.use('/api', generalLimiter);

// Ensure MongoDB is connected in serverless environments (e.g., Vercel Functions)
let dbConnectPromise = null;
function ensureDb() {
  if (mongoose.connection.readyState === 1) return Promise.resolve();
  if (!dbConnectPromise) {
    dbConnectPromise = mongoose
      .connect(env.mongoUri, { serverSelectionTimeoutMS: 15000 })
      .finally(() => {
        dbConnectPromise = null;
      });
  }
  return dbConnectPromise;
}

app.get('/api/health', async (_req, res) => {
  if (mongoose.connection.readyState !== 1) {
    try {
      await Promise.race([
        ensureDb(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('DB health timeout')), 3000)),
      ]);
    } catch {
      // report down below
    }
  }
  const up = mongoose.connection.readyState === 1;
  res.status(up ? 200 : 503).json({ status: up ? 'ok' : 'down', db: up ? 'up' : 'down' });
});

app.use('/api', async (req, _res, next) => {
  if (req.path === '/health') return next();
  try {
    await ensureDb();
    next();
  } catch (err) {
    next(err);
  }
});
import { getSettings } from './services/core.js';

app.get('/api/samples', wrap(async (_req, res) => {
  const [items, settings] = await Promise.all([SampleRequest.find({ isActive: true }).sort({ createdAt: 1 }).lean(), getSettings()]);
  res.json({
    items: items.map((s) => ({ id: s._id, title: s.title, category: s.category, text: s.text })),
    limits: { maxChars: settings.maxChars, maxMessages: settings.maxMessages || 20 },
  });
}));
app.use('/api/auth', authRoutes);
app.use('/api/analyze', analyzeRoutes);
app.use('/api/briefs', briefRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', notFound);

// production: serve the built React app from the same origin
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
if (env.isProd && fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use(errorHandler);
export default app;
