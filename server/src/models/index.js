import mongoose from 'mongoose';
import { FIELD_KEYS, STATUSES, DEFAULT_SETTINGS } from '../config/index.js';

const { Schema } = mongoose;
const opts = { timestamps: true };

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    email: { type: String, required: true, lowercase: true, trim: true, unique: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
    isDemo: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    lastLoginAt: Date,
  },
  opts,
);

const evidenceSchema = new Schema(
  {
    messageId: { type: String, required: true },
    quote: { type: String, required: true },
    start: Number,
    end: Number,
  },
  { _id: false },
);

const historySchema = new Schema(
  {
    value: { type: String, default: '' },
    status: { type: String, enum: STATUSES, required: true },
    evidence: [evidenceSchema],
    rejectedByUser: { type: Boolean, default: false },
  },
  { _id: false },
);

const messageSchema = new Schema(
  {
    id: { type: String, required: true },
    order: { type: Number, required: true },
    sender: { type: String, default: 'Client' },
    role: { type: String, enum: ['client', 'me', 'unknown'], default: 'client' },
    sentAt: { type: String, default: null },
    kind: { type: String, enum: ['request', 'reply'], default: 'request' },
    text: { type: String, default: '' },
  },
  { _id: false },
);

const fieldSchema = new Schema(
  {
    key: { type: String, enum: FIELD_KEYS, required: true },
    status: { type: String, enum: STATUSES, required: true },
    value: { type: String, default: '' },
    quote: { type: String, default: null },
    start: Number,
    end: Number,
    evidence: [evidenceSchema],
    history: [historySchema],
    vagueTerms: [String],
    demoted: { type: Boolean, default: false },
    edited: { type: Boolean, default: false },
    aiStatus: { type: String, required: true },
    aiValue: { type: String, default: '' },
    pendingClientUpdate: { type: Schema.Types.Mixed, default: null },
  },
  { _id: false },
);

const questionSchema = new Schema(
  {
    key: { type: String, enum: FIELD_KEYS, required: true },
    text: { type: String, required: true },
    reason: { type: String, default: '' },
    score: Number,
    risk: { type: String, enum: ['high', 'medium', 'low'] },
    resolved: { type: Boolean, default: false },
  },
  { _id: false },
);

const conflictQuoteSchema = new Schema(
  {
    messageId: { type: String, required: true },
    quote: { type: String, required: true },
    start: Number,
    end: Number,
  },
  { _id: false },
);

const conflictSchema = new Schema(
  {
    id: { type: String, required: true },
    fieldKeys: [String],
    explanation: { type: String, default: '' },
    a: conflictQuoteSchema,
    b: conflictQuoteSchema,
    question: { type: String, default: '' },
    status: { type: String, enum: ['open', 'first', 'second', 'dismissed'], default: 'open' },
    decidedByUser: { type: Boolean, default: false },
    settledByReply: { type: Boolean, default: false },
    previousFieldStates: { type: Schema.Types.Mixed, default: {} },
    previousQuestions: { type: [questionSchema], default: undefined },
  },
  { _id: false },
);

const briefSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    requestText: { type: String, required: true },
    messages: [messageSchema],
    fields: [fieldSchema],
    questions: [questionSchema],
    answeredQuestions: [{ _id: false, key: String, text: String, answer: String, messageId: String }],
    conflicts: [conflictSchema],
    vagueSpans: [{ _id: false, term: String, start: Number, end: Number }],
    vagueSpansByMsg: { type: Schema.Types.Mixed, default: {} },
    counts: { confirmed: Number, unclear: Number, missing: Number },
    model: String,
    isExample: { type: Boolean, default: false },
    lastSnapshot: { type: Schema.Types.Mixed, default: null },
  },
  opts,
);
briefSchema.index({ userId: 1, createdAt: -1 });
briefSchema.index({ title: 'text', requestText: 'text' });

const lexiconSchema = new Schema(
  {
    term: { type: String, required: true, lowercase: true, trim: true, minlength: 2, maxlength: 40, unique: true },
    category: { type: String, enum: ['style', 'time', 'scope', 'quantity', 'other'], default: 'other' },
    risk: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
    hint: { type: String, maxlength: 200, default: '' },
    isActive: { type: Boolean, default: true },
  },
  opts,
);

const settingSchema = new Schema(
  {
    key: { type: String, default: 'main', unique: true },
    fieldWeights: { type: Object, default: DEFAULT_SETTINGS.fieldWeights },
    statusFactors: { type: Object, default: DEFAULT_SETTINGS.statusFactors },
    maxChars: { type: Number, default: DEFAULT_SETTINGS.maxChars },
    guestAnalysesPerHour: { type: Number, default: DEFAULT_SETTINGS.guestAnalysesPerHour },
    userAnalysesPerDay: { type: Number, default: DEFAULT_SETTINGS.userAnalysesPerDay },
    minQuestions: { type: Number, default: DEFAULT_SETTINGS.minQuestions },
    maxQuestions: { type: Number, default: DEFAULT_SETTINGS.maxQuestions },
  },
  opts,
);

const sampleSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 80 },
    category: { type: String, default: 'General', maxlength: 40 },
    text: { type: String, required: true, maxlength: 5000 },
    isActive: { type: Boolean, default: true },
  },
  opts,
);

const logSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    ipHash: String,
    result: { type: String, enum: ['ok', 'error', 'blocked'], required: true },
    errorCode: String,
    latencyMs: { type: Number, default: 0 },
    inputLength: { type: Number, default: 0 },
    model: String,
    saved: { type: Boolean, default: false },
  },
  opts,
);
logSchema.index({ userId: 1, createdAt: -1 });
logSchema.index({ ipHash: 1, createdAt: -1 });
logSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });

export const User = mongoose.model('User', userSchema);
export const Brief = mongoose.model('Brief', briefSchema);
export const LexiconTerm = mongoose.model('LexiconTerm', lexiconSchema, 'lexicon_terms');
export const AppSetting = mongoose.model('AppSetting', settingSchema, 'app_settings');
export const SampleRequest = mongoose.model('SampleRequest', sampleSchema, 'sample_requests');
export const AnalysisLog = mongoose.model('AnalysisLog', logSchema, 'analysis_logs');
