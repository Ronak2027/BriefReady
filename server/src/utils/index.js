import crypto from 'node:crypto';
import { env } from '../config/index.js';

export class AppError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function parse(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) {
    const fields = {};
    for (const i of r.error.issues) fields[i.path.join('.') || '_'] ??= i.message;
    throw new AppError(400, 'VALIDATION', 'Please check the highlighted fields.', fields);
  }
  return r.data;
}

export const hashIp = (ip) => crypto.createHash('sha256').update(env.ipSalt + (ip || '')).digest('hex');

const CURLY = { '\u2018': "'", '\u2019': "'", '\u201C': '"', '\u201D': '"', '\u2013': '-', '\u2014': '-', '\u2212': '-' };

/** Normalises text char by char, returning the normalised string and a map back to original indices. */
export function normalizeWithMap(text) {
  let out = '';
  const map = [];
  for (let i = 0; i < text.length; i++) {
    let n = text[i].normalize('NFKC');
    n = [...n].map((c) => CURLY[c] ?? c).join('').toLowerCase();
    for (const c of n) {
      if (/\s/.test(c)) {
        if (out.endsWith(' ') || out === '') continue;
        out += ' ';
      } else out += c;
      map.push(i);
    }
  }
  return { norm: out, map };
}

export const normalizeQuote = (q) => normalizeWithMap(q).norm.trim();

export function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || '';
}
