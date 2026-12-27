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

export const DEFAULT_SETTINGS = {
  fieldWeights: { deliverable: 1.0, deadline: 0.9, done: 0.9, features: 0.8, content: 0.7, pages: 0.6, responsibilities: 0.6, style: 0.4 },
  statusFactors: { missing: 1, unclear: 0.8 },
  maxChars: 20000,
  maxMessages: 20,
  guestAnalysesPerHour: 30,
  userAnalysesPerDay: 100,
  minQuestions: 5,
  maxQuestions: 7,
};

export const FEATURE_CATEGORIES = [
  {
    category: 'payment',
    categoryPattern: /\b(payments?|payment\s+gateway|payment\s+integration|checkout)\b|\bbilling\s+(?:system|integration|portal)\b/i,
    providers: ['razorpay', 'stripe', 'paypal', 'phonepe', 'paytm', 'cash on delivery', 'cod', 'upi', 'square', 'braintree', 'adyen', 'mollie', 'payu', 'cashfree'],
  },
  {
    category: 'social login',
    categoryPattern: /\b(social\s+login|oauth|sso|single\s+sign[\s-]on|sign\s+in\s+with\s+social)\b/i,
    providers: ['google', 'facebook', 'apple', 'github', 'twitter', 'linkedin', 'microsoft', 'discord'],
  },
  {
    category: 'shipping',
    categoryPattern: /\b(shipping\s+integration|shipping\s+provider|shipping\s+api|courier\s+integration|logistics\s+integration|shipment\s+tracking)\b/i,
    providers: ['shiprocket', 'delhivery', 'fedex', 'dhl', 'usps', 'blue dart', 'bluedart', 'aramex', 'dtdc'],
    caseSensitiveProviders: ['UPS'],
  },
  {
    category: 'analytics',
    categoryPattern: /\b(analytics|web\s+tracking|event\s+tracking|telemetry)\b/i,
    providers: ['google analytics', 'ga4', 'mixpanel', 'amplitude', 'posthog', 'plausible', 'segment', 'hotjar', 'matomo'],
  },
  {
    category: 'email',
    categoryPattern: /\b(email\s+service|email\s+notifications?|transactional\s+email|email\s+integration)\b/i,
    providers: ['sendgrid', 'mailgun', 'postmark', 'resend', 'amazon ses', 'mailchimp', 'klaviyo', 'brevo', 'smtp'],
    caseSensitiveProviders: ['SES'],
  },
  {
    category: 'sms',
    categoryPattern: /\b(sms|text\s+notifications?|otp\s+via\s+sms)\b/i,
    providers: ['twilio', 'vonage', 'messagebird', 'msg91', 'gupshup', 'aws sns', 'sns', 'plivo'],
  },
  {
    category: 'maps',
    categoryPattern: /(?<!site\s)\b(maps?|geolocation|location\s+picker|map\s+integration)\b/i,
    providers: ['google maps', 'mapbox', 'leaflet', 'openstreetmap', 'apple maps', 'here maps'],
  },
];

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MONTHS = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
export const DATE_PATTERNS = [
  /\b(?:19|20)\d{2}[-/](?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12]\d|3[01])\b/,
  /\b(?:0?[1-9]|[12]\d|3[01])[/-](?:0?[1-9]|1[0-2])[/-](?:19|20)?\d{2}\b/,
  /\b(?:0?[1-9]|[12]\d|3[01])\.(?:0?[1-9]|1[0-2])\.(?:19|20)\d{2}\b/,
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTHS}(?:,?\\s+\\d{2,4})?\\b`, 'i'),
  new RegExp(`\\b${MONTHS}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{2,4})?\\b`, 'i'),
];

export function hasRealCalendarDate(text = '') {
  return DATE_PATTERNS.some((re) => re.test(text));
}

export function extractCalendarDate(text = '') {
  for (const re of DATE_PATTERNS) {
    const m = text.match(re);
    if (m) return m[0];
  }
  return null;
}

export function hasUnspecifiedFeatureCategory(text = '') {
  for (const entry of FEATURE_CATEGORIES) {
    if (!entry.categoryPattern.test(text)) continue;
    const hasProvider =
      entry.providers.some((p) => new RegExp(`\\b${esc(p)}\\b`, 'i').test(text)) ||
      (entry.caseSensitiveProviders || []).some((p) => new RegExp(`\\b${esc(p)}\\b`).test(text));
    if (!hasProvider) return true;
  }
  return false;
}

export function hasCountedOrMultiplePages(text = '') {
  if (/\b(?:\d+|one|single|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)[\s-]+(?:pages?|page|screens?|screen|views?|view|tabs?)\b/i.test(text)) {
    return true;
  }
  if (/\bpage\b/i.test(text) && !/\bpages\b/i.test(text) && !/\band\b/i.test(text)) {
    return false;
  }
  const cleaned = text
    .replace(/\b(?:some|a\s+few|few|several|multiple|standard|basic|main|key|core|other)\s+(?:pages?|screens?|views?)\b/gi, '')
    .replace(/\b(?:pages?|screens?|views?|etc\.?)\b/gi, '');
  const parts = cleaned
    .split(/[,/&+\n]|\band\b|\bplus\b/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  return parts.length >= 2;
}

export function applyStatusRules(field) {
  if (!field || field.status === 'missing') return field;
  if (field.status !== 'confirmed') return field;

  const allQuotes = [
    ...(Array.isArray(field.evidence) ? field.evidence.map((e) => e?.quote || '') : []),
    field.quote || '',
  ]
    .filter(Boolean)
    .join(' ');

  if (!field.value || !field.value.trim()) {
    return { ...field, status: allQuotes ? 'unclear' : 'missing' };
  }
  if (field.key === 'deadline' && !hasRealCalendarDate(allQuotes)) {
    return { ...field, status: 'unclear' };
  }
  if (field.key === 'features' && hasUnspecifiedFeatureCategory(`${allQuotes} ${field.value || ''}`)) {
    return { ...field, status: 'unclear' };
  }
  if (field.key === 'pages' && !hasCountedOrMultiplePages(`${allQuotes} ${field.value || ''}`)) {
    return { ...field, status: 'unclear' };
  }
  return field;
}

export const riskBand = (s) => (s >= 0.8 ? 'high' : s >= 0.5 ? 'medium' : 'low');

const DEFAULT_FALLBACK_QUESTION = {
  deadline: 'What exact calendar date do you need this delivered by?',
};

export function rankQuestions(fields, modelQuestions, settings = DEFAULT_SETTINGS, labels = FIELD_LABELS) {
  const order = FIELD_KEYS;
  const scored = fields
    .filter((f) => f.status !== 'confirmed')
    .map((f) => {
      const score = +(settings.fieldWeights[f.key] * settings.statusFactors[f.status]).toFixed(2);
      const q = (modelQuestions || []).find((x) => x.key === f.key);
      if (f.conflictDates?.length === 2) {
        return {
          key: f.key,
          text: `Which deadline date is correct: ${f.conflictDates[0]} or ${f.conflictDates[1]}?`,
          reason: 'Two different deadline dates appear in the client messages.',
          score,
          risk: riskBand(score),
          resolved: false,
        };
      }
      const qValid = q?.text?.trim() && (f.status !== 'unclear' || f.key !== 'deadline' || /date/i.test(q.text));
      return {
        key: f.key,
        text: qValid ? q.text.trim() : DEFAULT_FALLBACK_QUESTION[f.key] || `Could you tell us more about the ${labels[f.key].toLowerCase()}?`,
        reason:
          q?.reason?.trim() ||
          (f.status === 'missing' ? `${labels[f.key]} is not mentioned in the request.` : `${labels[f.key]} is only partly described.`),
        score,
        risk: riskBand(score),
        resolved: false,
      };
    });
  scored.sort((a, b) => b.score - a.score || order.indexOf(a.key) - order.indexOf(b.key));
  return scored.slice(0, settings.maxQuestions);
}

export const countStatuses = (fields) => ({
  confirmed: fields.filter((f) => f.status === 'confirmed').length,
  unclear: fields.filter((f) => f.status === 'unclear').length,
  missing: fields.filter((f) => f.status === 'missing').length,
});

export function spansOverlap(a, b) {
  if (!a || !b || a.messageId !== b.messageId) return false;
  if (a.start != null && a.end != null && b.start != null && b.end != null) {
    return Math.max(a.start, b.start) < Math.min(a.end, b.end);
  }
  const qa = String(a.quote || '').trim().toLowerCase();
  const qb = String(b.quote || '').trim().toLowerCase();
  return Boolean(qa && qb && (qa.includes(qb) || qb.includes(qa)));
}

const ONE_PAGE_CONF_RE = /\b(?:one|single|1)[\s-]?page\b/i;
const isOnePageConflict = (c) => Boolean(c && (ONE_PAGE_CONF_RE.test(c.a?.quote || '') || ONE_PAGE_CONF_RE.test(c.b?.quote || '')));

export function isContradictionQuestion(q, conflict) {
  if (!q || !conflict) return false;
  if (q.text && conflict.question && q.text.trim() === conflict.question.trim()) return true;
  if (!(conflict.fieldKeys || []).includes(q.key)) return false;
  if (isOnePageConflict(conflict) && /\b(?:one[\s-]?page|single[\s-]?page|separate\s+.*page|page\s+structure|multi[\s-]?page)\b/i.test(q.text || '')) {
    return true;
  }
  if (q.reason && /\b(?:conflict|contradict|disagree|both)\b/i.test(q.reason)) return true;
  return false;
}

function stripOnePagePhrase(text = '') {
  if (!ONE_PAGE_CONF_RE.test(text)) return text;
  const cleaned = text
    .replace(/\b(?:a\s+)?(?:simple\s+)?(?:one|single|1)[\s-]?page\s+(?:site|website|app|layout)\b/gi, 'website')
    .replace(/\b(?:one|single|1)[\s-]?page\s*/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,;:-]+|[\s,;:-]+$/g, '')
    .trim();
  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : text;
}

export function applyConflictEffects(fields, conflicts, modelQuestions = [], settings = DEFAULT_SETTINGS) {
  const openConflicts = (conflicts || []).filter((c) => c.status === 'open');
  const decidedConflicts = (conflicts || []).filter((c) => c.status !== 'open');
  const nextFields = (fields || []).map((f) => ({ ...f }));
  const extraQuestions = (modelQuestions || []).filter(
    (q) => !decidedConflicts.some((dc) => isContradictionQuestion(q, dc)),
  );

  // Collect true pre-conflict state across any existing open conflicts first (Finding 7)
  const truePreConflict = {};
  for (const c of openConflicts) {
    for (const [k, snap] of Object.entries(c.previousFieldStates || {})) {
      if (!truePreConflict[k]) truePreConflict[k] = snap;
    }
  }

  const suppressQuestionKeys = new Set();
  for (const c of openConflicts) {
    const affectedKeys = new Set((c.fieldKeys || []).filter((k) => FIELD_KEYS.includes(k)));
    const prevStates = { ...(c.previousFieldStates || {}) };
    const qKey = [...affectedKeys][0] || 'pages';
    for (const k of affectedKeys) {
      const f = nextFields.find((x) => x.key === k);
      if (!f || f.edited) continue;
      if (!prevStates[k]) {
        prevStates[k] = truePreConflict[k] || {
          status: f.status,
          value: f.value,
          evidence: f.evidence || [],
          history: f.history || [],
        };
      }
      if (!truePreConflict[k]) truePreConflict[k] = prevStates[k];
      if (f.status === 'confirmed') {
        f.status = 'unclear';
        f.aiStatus = 'unclear';
      }
      // Finding 7 (new): while a conflict is open, show only its own question for fields it lowered
      if (prevStates[k]?.status === 'confirmed' && k !== qKey) {
        suppressQuestionKeys.add(k);
      }
    }
    c.previousFieldStates = prevStates;

    if (c.question) {
      const idx = extraQuestions.findIndex((q) => q.key === qKey);
      const qObj = { key: qKey, text: c.question, reason: c.explanation };
      if (idx >= 0) extraQuestions[idx] = qObj;
      else extraQuestions.unshift(qObj);
    }
  }

  const ranked = rankQuestions(
    nextFields.filter((f) => !suppressQuestionKeys.has(f.key)),
    extraQuestions,
    settings,
    FIELD_LABELS,
  );
  const openQuestionKeys = new Set(openConflicts.map((c) => [...(c.fieldKeys || [])].find((k) => FIELD_KEYS.includes(k)) || 'pages'));
  const questions = ranked.map((rq) => {
    const prev = (modelQuestions || []).find((q) => q.key === rq.key);
    if (!prev) return rq;
    const isDecidedContradiction = decidedConflicts.some((dc) => isContradictionQuestion(prev, dc));
    const overriddenByOpen = openQuestionKeys.has(rq.key) && openConflicts.some((oc) => oc.question && oc.question.trim() === rq.text);
    const keepText = !isDecidedContradiction && !overriddenByOpen && prev.text?.trim() ? prev.text.trim() : rq.text;
    const keepResolved = !isDecidedContradiction && !overriddenByOpen ? !!prev.resolved : false;
    return { ...rq, text: keepText, resolved: keepResolved };
  });
  return { fields: nextFields, conflicts, questions, counts: countStatuses(nextFields) };
}

export function resolveConflict(brief, conflictId, choice, settings = DEFAULT_SETTINGS) {
  const conflicts = (brief.conflicts || []).map((c) => ({ ...c, previousFieldStates: { ...(c.previousFieldStates || {}) } }));
  const c = conflicts.find((x) => x.id === conflictId);
  if (!c) return null;

  const fields = (brief.fields || []).map((f) => ({ ...f, evidence: [...(f.evidence || [])], history: [...(f.history || [])] }));

  if (choice === 'open') {
    for (const [k, snap] of Object.entries(c.previousFieldStates || {})) {
      const f = fields.find((x) => x.key === k);
      if (!f || f.edited) continue;
      f.status = snap.status;
      f.value = snap.value ?? f.value;
      f.evidence = snap.evidence ?? f.evidence;
      f.history = snap.history ?? f.history;
      f.aiStatus = f.status;
      f.aiValue = f.value;
      f.quote = f.evidence[0]?.quote || null;
      f.start = f.evidence[0]?.start;
      f.end = f.evidence[0]?.end;
    }
    c.status = 'open';
    c.decidedByUser = false;
    const prevQs = Array.isArray(c.previousQuestions) ? c.previousQuestions : brief.questions || [];
    const currentByKey = new Map((brief.questions || []).map((q) => [q.key, q]));
    const baseQs = prevQs.map((q) => {
      const cur = currentByKey.get(q.key);
      return cur ? { ...q, resolved: !!cur.resolved } : q;
    });
    const applied = applyConflictEffects(fields, conflicts, baseQs, settings);
    return { ...brief, ...applied };
  }

  if (!Array.isArray(c.previousQuestions)) {
    c.previousQuestions = (brief.questions || []).map((q) => ({ ...q }));
  }

  if (choice === 'dismissed') {
    c.status = 'dismissed';
    c.decidedByUser = true;
    for (const [k, snap] of Object.entries(c.previousFieldStates || {})) {
      const f = fields.find((x) => x.key === k);
      if (!f || f.edited) continue;
      const stillInOtherOpen = conflicts.some((oc) => oc.id !== c.id && oc.status === 'open' && (oc.fieldKeys || []).includes(k));
      if (!stillInOtherOpen) {
        f.status = snap.status;
        f.aiStatus = f.status;
      }
    }
  } else if (choice === 'first' || choice === 'second') {
    c.status = choice;
    c.decidedByUser = true;
    const chosen = choice === 'first' ? c.a : c.b;
    const rejected = choice === 'first' ? c.b : c.a;
    const isOnePage = isOnePageConflict(c);
    const chosenIsOnePage = isOnePage && ONE_PAGE_CONF_RE.test(chosen.quote || '');

    for (const k of new Set((c.fieldKeys || []).filter((fk) => FIELD_KEYS.includes(fk)))) {
      const f = fields.find((x) => x.key === k);
      if (!f || f.edited) continue;
      if (!c.previousFieldStates[k]) {
        c.previousFieldStates[k] = { status: f.status, value: f.value, evidence: [...f.evidence], history: [...f.history] };
      }
      const hadRejected = f.evidence.some((e) => spansOverlap(e, rejected));
      if (isOnePage && !chosenIsOnePage && k === 'deliverable') {
        if (ONE_PAGE_CONF_RE.test(f.value || '')) {
          if (!f.history.some((h) => h.value === f.value)) {
            f.history.push({ value: f.value, status: f.status, evidence: [rejected], rejectedByUser: true });
          }
          f.value = stripOnePagePhrase(f.value);
        }
        const stillInOtherOpen = conflicts.some((oc) => oc.id !== c.id && oc.status === 'open' && (oc.fieldKeys || []).includes(k));
        if (!stillInOtherOpen) {
          const prevStatus = c.previousFieldStates[k]?.status || 'confirmed';
          f.status = applyStatusRules({ ...f, status: prevStatus === 'missing' ? 'unclear' : prevStatus }).status;
        }
        f.aiStatus = f.status;
        f.aiValue = f.value;
        continue;
      }
      if (hadRejected) {
        f.evidence = f.evidence.filter((e) => !spansOverlap(e, rejected));
        if (!f.history.some((h) => h.evidence?.some((e) => spansOverlap(e, rejected)))) {
          f.history.push({ value: f.value || rejected.quote, status: 'unclear', evidence: [rejected], rejectedByUser: true });
        }
      }
      if (isOnePage && chosenIsOnePage && k === 'pages') {
        if (!hadRejected && f.value && f.value !== 'One-page site') {
          if (!f.history.some((h) => h.value === f.value)) {
            f.history.push({ value: f.value, status: f.status, evidence: f.evidence.length ? [...f.evidence] : [rejected], rejectedByUser: true });
          }
        }
        if (f.evidence.length === 0) {
          f.evidence = [chosen];
        }
        f.value = 'One-page site';
        f.status = 'confirmed';
        f.quote = f.evidence[0]?.quote || null;
        f.start = f.evidence[0]?.start;
        f.end = f.evidence[0]?.end;
        f.aiStatus = f.status;
        f.aiValue = f.value;
        continue;
      }
      f.quote = f.evidence[0]?.quote || null;
      f.start = f.evidence[0]?.start;
      f.end = f.evidence[0]?.end;
      if (f.evidence.length === 0) {
        f.value = '';
        f.status = 'missing';
      } else {
        if (hadRejected) {
          const joined = f.evidence.map((e) => e.quote).join('; ');
          f.value = isOnePage && !chosenIsOnePage ? stripOnePagePhrase(joined) : joined;
        } else if (isOnePage && !chosenIsOnePage && ONE_PAGE_CONF_RE.test(f.value || '')) {
          if (!f.history.some((h) => h.value === f.value)) {
            f.history.push({ value: f.value, status: f.status, evidence: [rejected], rejectedByUser: true });
          }
          f.value = stripOnePagePhrase(f.value);
        }

        const stillInOtherOpen = conflicts.some((oc) => oc.id !== c.id && oc.status === 'open' && (oc.fieldKeys || []).includes(k));
        if (!stillInOtherOpen) {
          const prevStatus = c.previousFieldStates[k]?.status || 'confirmed';
          f.status = applyStatusRules({ ...f, status: prevStatus === 'missing' ? 'unclear' : prevStatus }).status;
        }
      }
      f.aiStatus = f.status;
      f.aiValue = f.value;
    }
  }

  const applied = applyConflictEffects(fields, conflicts, brief.questions || [], settings);
  return { ...brief, ...applied };
}
