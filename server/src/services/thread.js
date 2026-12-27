const MONTHS = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

function parseTimePart(str = '') {
  const m = str.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?/i);
  if (!m) return { h: 0, min: 0, sec: 0 };
  let h = Number(m[1]);
  const min = Number(m[2]);
  const sec = Number(m[3] || 0);
  const ap = (m[4] || '').toLowerCase();
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  return { h, min, sec };
}

/**
 * Parses clear dates into a UTC timestamp (ms).
 * Treats DD/MM/YYYY as day/month. Returns null if missing or ambiguous (e.g. no year).
 */
export function parseClearDate(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim();
  const time = parseTimePart(s);

  // ISO: YYYY-MM-DD
  let m = s.match(/\b((?:19|20)\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (m) {
    const [, y, mo, d] = m.map(Number);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return Date.UTC(y, mo - 1, d, time.h, time.min, time.sec);
    }
    return null;
  }

  // DD/MM/YYYY or DD/MM/YY (day/month)
  m = s.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/);
  if (m) {
    const d = Number(m[1]);
    const mo = Number(m[2]);
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return Date.UTC(y, mo - 1, d, time.h, time.min, time.sec);
    }
    return null;
  }

  // "2 Dec 2026" / "2nd of December 2026"
  m = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]+),?\s+((?:19|20)\d{2})\b/i);
  if (m && MONTHS[m[2].toLowerCase()] !== undefined) {
    const d = Number(m[1]);
    const mo = MONTHS[m[2].toLowerCase()];
    const y = Number(m[3]);
    return Date.UTC(y, mo, d, time.h, time.min, time.sec);
  }

  // "Dec 2, 2026" / "December 2 2026"
  m = s.match(/\b([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+((?:19|20)\d{2})\b/i);
  if (m && MONTHS[m[1].toLowerCase()] !== undefined) {
    const mo = MONTHS[m[1].toLowerCase()];
    const d = Number(m[2]);
    const y = Number(m[3]);
    return Date.UTC(y, mo, d, time.h, time.min, time.sec);
  }

  return null;
}

function cleanSender(raw = '') {
  const s = raw.replace(/<[^>]+>/g, '').replace(/["']/g, '').trim();
  return s || 'Client';
}

function inferRole(sender = '') {
  return /^(me|freelancer|you|developer|designer|agency)$/i.test(sender.trim()) ? 'me' : 'client';
}

function stripQuotePrefix(block) {
  return block
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*>\s?/, ''))
    .join('\n')
    .trim();
}

function parseWhatsApp(text) {
  const lines = text.split(/\r?\n/);
  const reBracket = /^\[(\d{1,2}[/-]\d{1,2}[/-]\d{2,4},\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)\]\s*([^:]+):\s*(.*)$/i;
  const reDash = /^(\d{1,2}[/-]\d{1,2}[/-]\d{2,4},\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?)\s*-\s*([^:]+):\s*(.*)$/i;

  const msgs = [];
  let cur = null;
  for (const line of lines) {
    const m = line.match(reBracket) || line.match(reDash);
    if (m) {
      if (cur) msgs.push(cur);
      const sender = cleanSender(m[2]);
      cur = { sender, role: inferRole(sender), sentAt: m[1].trim(), text: m[3] };
    } else if (cur) {
      cur.text += (cur.text ? '\n' : '') + line;
    } else if (line.trim()) {
      return null; // non-WhatsApp leading content
    }
  }
  if (cur) msgs.push(cur);
  return msgs.length > 1 ? msgs : null;
}

function parseHeaderBlocks(text) {
  // Split at "From: ..." header blocks (optionally preceded by -----Original Message-----)
  const lines = text.split(/\r?\n/);
  const starts = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*-{2,}\s*Original Message\s*-{2,}\s*$/i.test(lines[i])) {
      starts.push({ idx: i, hasSep: true });
    } else if (/^\s*From:\s*\S+/i.test(lines[i])) {
      const prevSep = starts.length && starts[starts.length - 1].hasSep && i - starts[starts.length - 1].idx <= 2;
      if (!prevSep) starts.push({ idx: i, hasSep: false });
    }
  }
  if (starts.length === 0) return null;

  const blocks = [];
  if (starts[0].idx > 0) {
    const lead = lines.slice(0, starts[0].idx).join('\n').trim();
    if (lead) blocks.push({ sender: 'Client', role: 'client', sentAt: null, text: lead });
  }

  for (let s = 0; s < starts.length; s++) {
    const start = starts[s].idx;
    const end = s + 1 < starts.length ? starts[s + 1].idx : lines.length;
    let i = start;
    if (/^\s*-{2,}\s*Original Message\s*-{2,}\s*$/i.test(lines[i])) i++;

    let sender = 'Client';
    let sentAt = null;
    while (i < end) {
      const line = lines[i];
      const mFrom = line.match(/^\s*From:\s*(.+)$/i);
      const mDate = line.match(/^\s*(?:Date|Sent):\s*(.+)$/i);
      const mHdr = line.match(/^\s*(?:To|Cc|Bcc|Subject):\s*(.*)$/i);
      if (mFrom) {
        sender = cleanSender(mFrom[1]);
        i++;
      } else if (mDate) {
        sentAt = mDate[1].trim();
        i++;
      } else if (mHdr) {
        i++;
      } else if (!line.trim() && i === start) {
        i++;
      } else {
        break;
      }
    }
    const body = lines.slice(i, end).join('\n').trim();
    if (body) blocks.push({ sender, role: inferRole(sender), sentAt, text: body });
  }

  return blocks.length > 1 ? blocks : null;
}

function parseOnWrote(text) {
  const re = /(?:^|\n)\s*On\s+([^\n,]+(?:,\s*\d{4})?(?:,\s*at\s*[^\n]+)?),\s*([^:\n]+?)\s+wrote:\s*\n/i;
  const m = text.match(re);
  if (!m) return null;

  const before = text.slice(0, m.index).trim();
  const after = text.slice(m.index + m[0].length);
  const sentAt = m[1].trim();
  const sender = cleanSender(m[2]);

  const unquoted = stripQuotePrefix(after);
  const nested = parseOnWrote(unquoted) || parseHeaderBlocks(unquoted);

  const msgs = [];
  if (nested) {
    // First nested message belongs to the "On ... wrote:" sender/date if it has no own sender/date
    if (nested[0] && !nested[0].sentAt) {
      nested[0].sentAt = sentAt;
      if (nested[0].sender === 'Client') {
        nested[0].sender = sender;
        nested[0].role = inferRole(sender);
      }
    }
    msgs.push(...nested);
  } else if (unquoted) {
    msgs.push({ sender, role: inferRole(sender), sentAt, text: unquoted });
  }
  if (before) msgs.push({ sender: 'Client', role: 'client', sentAt: null, text: before });
  return msgs.length > 1 ? msgs : null;
}

function deduplicateQuotedCopies(msgs) {
  const norm = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  return msgs.map((m, idx) => {
    let text = m.text.trim();
    for (let j = 0; j < msgs.length; j++) {
      if (j === idx) continue;
      const other = msgs[j].text.trim();
      if (other.length < 15) continue;
      const pos = text.lastIndexOf(other);
      if (pos > 0 && text.slice(pos).trim() === other) {
        text = text.slice(0, pos).replace(/\n+[-_\s]*$/, '').trim();
      } else if (norm(text) !== norm(other)) {
        // Check trailing > quoted lines matching other
        const lines = text.split(/\r?\n/);
        let cut = lines.length;
        while (cut > 0 && /^\s*>/.test(lines[cut - 1])) cut--;
        if (cut < lines.length && cut > 0) {
          const quotedTail = stripQuotePrefix(lines.slice(cut).join('\n'));
          if (norm(quotedTail) === norm(other)) {
            text = lines.slice(0, cut).join('\n').trim();
          }
        }
      }
    }
    return { ...m, text };
  }).filter((m) => m.text.length > 0);
}

/**
 * Splits a pasted thread into ordered messages.
 * Single messages stay 1 message.
 */
export function parseThread(rawText = '') {
  const text = String(rawText || '').trim();
  if (!text) return [];

  let parsed = parseWhatsApp(text) || parseHeaderBlocks(text) || parseOnWrote(text);
  if (!parsed || parsed.length <= 1) {
    return [{ id: 'm1', order: 0, sender: 'Client', role: 'client', sentAt: null, kind: 'request', text }];
  }

  parsed = deduplicateQuotedCopies(parsed);
  if (parsed.length <= 1) {
    return [{ id: 'm1', order: 0, sender: parsed[0]?.sender || 'Client', role: parsed[0]?.role || 'client', sentAt: parsed[0]?.sentAt || null, kind: 'request', text: parsed[0]?.text || text }];
  }

  const withDates = parsed.map((m, i) => ({ ...m, _idx: i, _ts: parseClearDate(m.sentAt) }));
  const allDatesClear = withDates.every((m) => m._ts !== null);
  if (allDatesClear) {
    withDates.sort((a, b) => a._ts - b._ts || a._idx - b._idx);
  }

  return withDates.map((m, i) => ({
    id: `m${i + 1}`,
    order: i,
    sender: m.sender || 'Client',
    role: m.role || 'client',
    sentAt: m.sentAt || null,
    kind: i === 0 ? 'request' : 'reply',
    text: m.text,
  }));
}
