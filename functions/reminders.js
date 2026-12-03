/*  Shared Tempo reminder sender.
 *
 *  The web app creates a capability-based push subscription keyed by the
 *  SHA-256 hash of a random secret held only on that device. Each subscription
 *  carries the device's FCM token, reminder preference, time zone, and a snapshot
 *  of the schedule. This module is shared by the Vercel route (api/sendReminders.js)
 *  and the optional Firebase Function so both send identically.
 *
 *  Time handling matters here: we compare wall-clock minutes in the device's
 *  own time zone rather than doing epoch arithmetic, which avoids DST and
 *  offset-sign bugs. A reminder is due when its local trigger time has passed
 *  within a catch-up window, covering delayed scheduler runs.
 */
'use strict';

const DAY_MS = 86400000;
const MIN_MS = 60000;
const CATCHUP_MIN = 30;     /* scheduler may run late (GitHub Actions/Vercel) */
const MAX_EVENTS = 500;
const MAX_SENT_AGE_MS = 30 * DAY_MS;

const pad = (n) => String(n).padStart(2, '0');
const dateKeyUTC = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parseKeyUTC = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const addDaysKey = (k, days) => dateKeyUTC(new Date(parseKeyUTC(k) + days * DAY_MS));
/* Firestore map keys cannot contain . ~ * / [ ]. Event ids are user data, so
   encode them to hex before using them in the dedupe map. */
const keyPart = (value) => Buffer.from(String(value || ''), 'utf8').toString('hex').slice(0, 160);
const minsLabel = (n) => {
  const h = Math.floor(n / 60), m = n % 60;
  return (h % 12 || 12) + ':' + pad(m) + ' ' + (h >= 12 ? 'PM' : 'AM');
};

function occurs(event, key) {
  if (!event || typeof event.date !== 'string') return false;
  if (event.date === key) return true;
  if (event.date > key || event.repeat === 'once') return false;
  if (Array.isArray(event.excludedDates) && event.excludedDates.includes(key)) return false;
  const start = new Date(parseKeyUTC(event.date));
  const day = new Date(parseKeyUTC(key));
  return event.repeat === 'daily' ||
    (event.repeat === 'weekdays' && day.getUTCDay() > 0 && day.getUTCDay() < 6) ||
    (event.repeat === 'weekly' && start.getUTCDay() === day.getUTCDay());
}

function resolveEvent(event, key) {
  const override = event.overrides && event.overrides[key];
  if (!override) return event;
  const r = Object.assign({}, event, override);
  r.start = override.start !== undefined ? override.start : event.start;
  r.end = override.end !== undefined ? override.end : event.end;
  r.title = override.title !== undefined ? override.title : event.title;
  r.id = event.id; r.date = event.date; r.repeat = event.repeat;
  return r;
}

const timeFormatters = new Map();

/* Current local date + minute-of-day for a subscription's time zone.
   Falls back to the saved UTC offset if the zone is missing or unrecognized. */
function localParts(now, sub) {
  const tz = sub && typeof sub.timeZone === 'string' ? sub.timeZone : '';
  if (tz && /^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(tz)) {
    try {
      let fmt = timeFormatters.get(tz);
      if (!fmt) {
        fmt = new Intl.DateTimeFormat('en-CA', {
          timeZone: tz,
          year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
        });
        timeFormatters.set(tz, fmt);
      }
      const parts = {};
      fmt.formatToParts(new Date(now)).forEach((p) => {
        if (p.type !== 'literal') parts[p.type] = p.value;
      });
      const hour = Number(parts.hour) % 24;
      return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: hour * 60 + Number(parts.minute) };
    } catch (err) { /* fall through to offset */ }
  }
  const offset = Number(sub && sub.tzOffset);
  const shifted = new Date(now - (Number.isFinite(offset) ? offset : 0) * MIN_MS);
  return {
    date: dateKeyUTC(shifted),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes()
  };
}

/* Reminders whose trigger has just passed. Includes tomorrow's early events
   (a reminder can cross midnight) and today's early events with a negative
   trigger minute. Keys use the event's own date so each occurrence fires once. */
function computeDue(sub, now) {
  const events = Array.isArray(sub && sub.events) ? sub.events : [];
  if (!events.length) return [];
  const lead = Math.max(0, Number(sub.lead) || 0);
  const local = localParts(now, sub);
  const days = [
    { key: local.date, offset: 0 },
    { key: addDaysKey(local.date, 1), offset: 1440 }
  ];
  const due = [];
  for (const day of days) {
    for (const event of events) {
      if (!occurs(event, day.key)) continue;
      const rec = resolveEvent(event, day.key);
      const start = Number(rec.start);
      if (!Number.isFinite(start) || start < 0 || start >= 1440) continue;
      const trigger = day.offset + start - lead;
      const delta = local.minutes - trigger;
      if (delta < 0 || delta > CATCHUP_MIN) continue;
      const end = Number(rec.end);
      due.push({
        key: day.key + '|' + keyPart(rec.id) + '|' + lead,
        date: day.key,
        id: String(rec.id || ''),
        title: String(rec.title || 'Time block').slice(0, 120),
        start,
        end: Number.isFinite(end) && end >= 0 && end <= 1440 ? end : Math.min(1440, start + 60)
      });
    }
  }
  return due;
}

/* Keep untrusted subscription input small and predictable. */
function sanitizeEvents(events) {
  if (!Array.isArray(events)) return [];
  const out = [];
  for (const raw of events.slice(0, MAX_EVENTS)) {
    if (!raw || typeof raw !== 'object') continue;
    if (typeof raw.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date)) continue;
    const start = Number(raw.start);
    const end = Number(raw.end);
    if (!Number.isFinite(start) || start < 0 || start >= 1440) continue;
    const event = {
      id: String(raw.id || '').slice(0, 80),
      title: String(raw.title || 'Time block').slice(0, 120),
      date: raw.date,
      start,
      end: Number.isFinite(end) && end >= 0 && end <= 1440 ? end : Math.min(1440, start + 60),
      repeat: ['once', 'daily', 'weekdays', 'weekly'].includes(raw.repeat) ? raw.repeat : 'once'
    };
    if (Array.isArray(raw.excludedDates)) {
      event.excludedDates = raw.excludedDates
        .filter((k) => typeof k === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(k))
        .slice(0, 200);
    }
    if (raw.overrides && typeof raw.overrides === 'object') {
      const overrides = {};
      for (const key of Object.keys(raw.overrides).slice(0, 200)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
        const value = raw.overrides[key];
        if (!value || typeof value !== 'object') continue;
        const clean = {};
        if (value.start !== undefined) {
          const v = Number(value.start);
          if (Number.isFinite(v) && v >= 0 && v < 1440) clean.start = v;
        }
        if (value.end !== undefined) {
          const v = Number(value.end);
          if (Number.isFinite(v) && v >= 0 && v <= 1440) clean.end = v;
        }
        if (value.title !== undefined) clean.title = String(value.title).slice(0, 120);
        overrides[key] = clean;
      }
      event.overrides = overrides;
    }
    out.push(event);
  }
  return out;
}

/* Claim due reminders in a transaction, then send once outside it. Overlapping
   scheduler runs therefore cannot send the same reminder twice. */
async function claimDue(db, ref, due, now) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return [];
    const data = snap.data() || {};
    if (data.enabled !== true || typeof data.fcmToken !== 'string' || !data.fcmToken) return [];
    const sent = data.sent && typeof data.sent === 'object' ? data.sent : {};
    const fresh = due.filter((d) => !sent[d.key]);
    if (!fresh.length) return [];
    const next = {};
    for (const key of Object.keys(sent)) {
      if (now - Number(sent[key]) < MAX_SENT_AGE_MS) next[key] = sent[key];
    }
    for (const d of fresh) next[d.key] = now;
    tx.update(ref, { sent: next });
    return fresh;
  });
}

function messageFor(due) {
  const first = due[0];
  const title = due.length === 1 ? 'Time for ' + first.title : 'Time for ' + due.map((d) => d.title).join(', ');
  const body = due.length === 1
    ? minsLabel(first.start) + ' \u2013 ' + minsLabel(first.end)
    : due.map((d) => minsLabel(d.start)).join(' \u00b7 ');
  const tag = 'tempo-' + (due.length === 1 ? (first.id || 'block') + '-' + first.date : 'multi-' + first.date);
  return {
    title: title.slice(0, 180),
    body: body.slice(0, 180),
    tag,
    id: due.length === 1 ? first.id : 'multiple',
    url: './'
  };
}

/* Safari/iOS displays notification payloads reliably; data-only messages can be
   delivered late or count as silent pushes (which iOS may terminate). Keep the
   data copy for tags/click targets but let the top-level notification drive the
   display. Do not add webpush.notification: relative icon URLs there can make
   FCM reject the whole send as invalid-argument. */
function pushMessage(msg) {
  return {
    notification: { title: msg.title, body: msg.body },
    data: {
      title: msg.title,
      body: msg.body,
      tag: msg.tag,
      id: msg.id,
      url: msg.url
    }
  };
}

function testMessage(title, body) {
  return pushMessage({ title, body, tag: 'tempo-test', id: 'test', url: './' });
}

async function sendDue(db, messaging, now = Date.now(), options = {}) {
  const limit = Number(options.limit) > 0 ? Number(options.limit) : 5000;
  const snap = await db.collection('pushSubscriptions').limit(limit).get();
  const summary = { subscriptions: snap.size, due: 0, sent: 0, invalid: 0, failed: 0 };

  for (const doc of snap.docs) {
    const sub = doc.data();
    if (!sub || sub.enabled !== true || typeof sub.fcmToken !== 'string' || !sub.fcmToken) continue;
    const due = computeDue(sub, now);
    if (!due.length) continue;
    summary.due += due.length;

    let claimed;
    try {
      claimed = await claimDue(db, doc.ref, due, now);
    } catch (err) {
      console.warn('Tempo reminder claim failed:', (err && err.message) || err);
      continue;
    }
    if (!claimed.length) continue;

    const msg = messageFor(claimed);
    try {
      await messaging.send(Object.assign({ token: sub.fcmToken }, pushMessage(msg)));
      summary.sent += 1;
    } catch (err) {
      const code = err && err.code;
      if (code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token' ||
          code === 'messaging/installation-id-not-registered') {
        summary.invalid += 1;
        await doc.ref.delete().catch(() => {});
      } else {
        summary.failed += 1;
        console.warn('Tempo reminder send failed:', code || (err && err.message) || err);
        /* Keep the subscription and leave a breadcrumb so a payload/credentials
           problem is visible instead of silently deleting a valid device. */
        await doc.ref.update({
          lastError: (code || 'send-failed') + ': ' + String((err && err.message) || err),
          lastErrorAt: now
        }).catch(() => {});
      }
    }
  }

  return summary;
}

module.exports = {
  CATCHUP_MIN,
  MAX_EVENTS,
  computeDue,
  sanitizeEvents,
  testMessage,
  sendDue
};
