import mongoose from 'mongoose';
import { env } from './config/index.js';
import app from './app.js';

try {
  await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 15000 });
  console.log('MongoDB connected');
} catch (e) {
  console.error('MongoDB connection failed:', e.message);
  process.exit(1);
}
app.listen(env.port, () => console.log(`API listening on http://localhost:${env.port}`));
