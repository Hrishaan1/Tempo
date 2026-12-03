/*  Exercises the Vercel serverless routes end-to-end with a mocked Firebase
 *  Admin layer, so no credentials or network are needed. Run with: node --test
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');

const calendar = require('../functions/calendar.js');

/* ---- in-memory Firestore stand-in ---- */

function makeDb() {
  const docs = new Map();
  const docRef = (path) => ({
    path,
    get: async () => ({ exists: docs.has(path), data: () => docs.get(path) }),
    set: async (data) => { docs.set(path, data); },
    update: async (data) => { docs.set(path, Object.assign({}, docs.get(path), data)); },
    delete: async () => { docs.delete(path); },
    collection: (name) => collectionRef(path + '/' + name),
    ref: { path },
  });
  const collectionRef = (base) => ({
    doc: (id) => docRef(base + '/' + id),
    limit: (n) => ({
      get: async () => {
        const prefix = base + '/';
        const matched = [...docs.entries()]
          .filter(([path]) => path.indexOf(prefix) === 0 && path.slice(prefix.length).indexOf('/') === -1)
          .slice(0, n);
        return {
          size: matched.length,
          docs: matched.map(([path, data]) => ({ id: path.slice(prefix.length), ref: docRef(path), data: () => data })),
        };
      },
    }),
  });
  return {
    docs,
    collection: (name) => collectionRef(name),
    batch: () => {
      const ops = [];
      return {
        set: (ref, data) => ops.push(() => ref.set(data)),
        delete: (ref) => ops.push(() => ref.delete()),
        commit: async () => { for (const op of ops) await op(); },
      };
    },
    runTransaction: async (fn) => fn({
      get: (ref) => ref.get(),
      update: (ref, data) => { docs.set(ref.path, Object.assign({}, docs.get(ref.path), data)); },
    }),
  };
}

const sentMessages = [];

const db = makeDb();
const adminPath = require.resolve('../api/_firebaseAdmin.js');
require.cache[adminPath] = {
  id: adminPath,
  filename: adminPath,
  loaded: true,
  exports: {
    getDb: () => db,
    getMessaging: () => ({
      send: async (msg) => {
        if (msg.token === 'bad-token') {
          const err = new Error('not registered');
          err.code = 'messaging/registration-token-not-registered';
          throw err;
        }
        if (msg.token === 'bad-payload-token') {
          const err = new Error('invalid message payload');
          err.code = 'messaging/invalid-argument';
          throw err;
        }
        sentMessages.push(msg);
        return 'message-1';
      },
    }),
    getAuth: () => ({}),
    serverTimestamp: () => new Date('2026-01-01T00:00:00Z'),
    verifyBearer: async (req) => {
      const header = String((req.headers && req.headers.authorization) || '');
      if (header === 'Bearer good') return 'user-1';
      const err = new Error('Sign in to use Apple Calendar.');
      err.status = 401;
      throw err;
    },
  },
};

const create = require('../api/createAppleCalendarToken.js');
const revoke = require('../api/revokeAppleCalendarToken.js');
const feed = require('../api/appleCalendarFeed.js');
const pushSubscription = require('../api/pushSubscription.js');
const sendReminders = require('../api/sendReminders.js');
const sendTestPush = require('../api/sendTestPush.js');
const reminders = require('../functions/reminders.js');

/* ---- request/response doubles ---- */

function makeReq(opts = {}) {
  return {
    method: opts.method || 'GET',
    headers: opts.headers || {},
    query: opts.query || {},
    body: opts.body,
    socket: {},
    ip: opts.ip || '127.0.0.1',
  };
}
function makeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    end(b) { this.body = b === undefined ? '' : String(b); },
  };
}

const todayKey = () => new Date().toISOString().slice(0, 10);

test('create rejects an unauthenticated request', async () => {
  const res = makeRes();
  await create(makeReq({ method: 'POST' }), res);
  assert.equal(res.statusCode, 401);
});

test('create rejects the wrong method', async () => {
  const res = makeRes();
  await create(makeReq({ method: 'GET', headers: { authorization: 'Bearer good' } }), res);
  assert.equal(res.statusCode, 405);
});

test('create stores only a hash and returns the token once', async () => {
  db.docs.set('users/user-1/schedule/main', {
    events: [{ id: 'e1', title: 'Math homework', date: todayKey(), start: 960, end: 1020, repeat: 'once' }],
    allDay: [],
    updatedAt: '2026-01-01T00:00:00Z',
  });

  const res = makeRes();
  await create(makeReq({ method: 'POST', headers: { authorization: 'Bearer good' } }), res);
  assert.equal(res.statusCode, 200);

  const token = JSON.parse(res.body).token;
  assert.match(token, /^[A-Za-z0-9_-]{20,}$/);

  const hash = calendar.hashToken(token);
  const index = db.docs.get('calendarSubscriptions/' + hash);
  assert.ok(index, 'index doc written');
  assert.equal(index.uid, 'user-1');
  assert.equal(index.active, true);

  const marker = db.docs.get('users/user-1/integrations/appleCalendar');
  assert.equal(marker.tokenHash, hash);

  /* the feed now serves that user's schedule */
  const feedRes = makeRes();
  await feed(makeReq({ method: 'GET', query: { token } }), feedRes);
  assert.equal(feedRes.statusCode, 200);
  assert.match(feedRes.headers['content-type'], /text\/calendar/);
  assert.match(feedRes.body, /BEGIN:VCALENDAR/);
  assert.match(feedRes.body, /SUMMARY:Math homework/);
});

test('feed returns 404 for an unknown token', async () => {
  const res = makeRes();
  await feed(makeReq({ query: { token: 'Z'.repeat(43) } }), res);
  assert.equal(res.statusCode, 404);
  assert.equal(res.body, 'Not found');
});

test('revoke removes the lookup so the feed 404s', async () => {
  const token = 'A'.repeat(43);
  const hash = calendar.hashToken(token);
  db.docs.set('calendarSubscriptions/' + hash, { uid: 'user-1', active: true });
  db.docs.set('users/user-1/integrations/appleCalendar', { active: true, tokenHash: hash });

  const before = makeRes();
  await feed(makeReq({ query: { token } }), before);
  assert.equal(before.statusCode, 200);

  const revokeRes = makeRes();
  await revoke(makeReq({ method: 'POST', headers: { authorization: 'Bearer good' } }), revokeRes);
  assert.equal(revokeRes.statusCode, 200);

  const after = makeRes();
  await feed(makeReq({ query: { token } }), after);
  assert.equal(after.statusCode, 404);
});

test('feed supports conditional requests', async () => {
  const token = 'B'.repeat(43);
  const hash = calendar.hashToken(token);
  db.docs.set('calendarSubscriptions/' + hash, { uid: 'user-1', active: true });
  db.docs.set('users/user-1/schedule/main', {
    events: [{ id: 'e2', title: 'Read', date: todayKey(), start: 600, end: 660, repeat: 'once' }],
    allDay: [],
  });

  const first = makeRes();
  await feed(makeReq({ method: 'GET', query: { token } }), first);
  const etag = first.headers.etag;
  assert.ok(etag);

  const second = makeRes();
  await feed(makeReq({ method: 'GET', query: { token }, headers: { 'if-none-match': etag } }), second);
  assert.equal(second.statusCode, 304);
});

/* ---- reminder delivery ---- */

test('computeDue uses the device wall clock, not UTC offsets', () => {
  const sub = {
    timeZone: 'America/New_York',
    lead: 5,
    events: [{ id: 'e1', title: 'Math', date: '2026-01-15', start: 540, end: 600, repeat: 'once' }],
  };
  const due = reminders.computeDue(sub, Date.UTC(2026, 0, 15, 14, 0));
  assert.equal(due.length, 1);
  assert.equal(due[0].id, 'e1');
  assert.equal(due[0].title, 'Math');

  const late = reminders.computeDue(sub, Date.UTC(2026, 0, 15, 15, 0));
  assert.equal(late.length, 0, 'only sends within the catch-up window');
});

test('computeDue falls back to a saved UTC offset', () => {
  const sub = {
    tzOffset: 300,
    lead: 0,
    events: [{ id: 'e2', title: 'Read', date: '2026-01-15', start: 540, end: 600, repeat: 'once' }],
  };
  const due = reminders.computeDue(sub, Date.UTC(2026, 0, 15, 14, 2));
  assert.equal(due.length, 1);
  assert.equal(due[0].id, 'e2');
});

test('computeDue handles weekday repeats in local time', () => {
  const sub = {
    timeZone: 'America/New_York',
    lead: 0,
    events: [{ id: 'e3', title: 'Standup', date: '2026-01-12', start: 540, end: 555, repeat: 'weekdays' }],
  };
  assert.equal(reminders.computeDue(sub, Date.UTC(2026, 0, 15, 14, 1)).length, 1);
  assert.equal(reminders.computeDue(sub, Date.UTC(2026, 0, 17, 14, 1)).length, 0, 'Saturday');
});

test('sanitizeEvents rejects junk and caps fields', () => {
  const clean = reminders.sanitizeEvents([
    null,
    { date: 'nope', start: 10 },
    { id: 'ok', title: 'x'.repeat(500), date: '2026-01-15', start: 540, end: 600, repeat: 'daily' },
    { id: 'bad', date: '2026-01-15', start: 2000 },
  ]);
  assert.equal(clean.length, 1);
  assert.equal(clean[0].title.length, 120);
  assert.equal(clean[0].repeat, 'daily');
});

test('pushSubscription stores a hash, never the capability secret', async () => {
  const secret = 'a'.repeat(64);
  const res = makeRes();
  await pushSubscription(makeReq({
    method: 'POST',
    body: {
      secret,
      token: 'fcm-token-abcdefghijklmnop',
      lead: 15,
      timeZone: 'America/New_York',
      tzOffset: 300,
      events: [{ id: 'e4', title: 'Write', date: '2026-01-15', start: 600, end: 660, repeat: 'once' }],
    },
  }), res);

  assert.equal(res.statusCode, 200);
  const id = require('node:crypto').createHash('sha256').update(secret).digest('hex');
  const stored = db.docs.get('pushSubscriptions/' + id);
  assert.ok(stored, 'subscription stored by hash');
  assert.equal(stored.enabled, true);
  assert.equal(stored.lead, 15);
  assert.equal(stored.timeZone, 'America/New_York');
  assert.equal(JSON.stringify(stored).indexOf(secret), -1);
});

test('pushSubscription rejects a malformed capability', async () => {
  const res = makeRes();
  await pushSubscription(makeReq({ method: 'POST', body: { secret: 'short', token: 'x'.repeat(30) } }), res);
  assert.equal(res.statusCode, 400);
});

test('turning reminders off deletes the subscription', async () => {
  const secret = 'b'.repeat(64);
  const id = require('node:crypto').createHash('sha256').update(secret).digest('hex');
  db.docs.set('pushSubscriptions/' + id, { enabled: true, fcmToken: 't' });
  const res = makeRes();
  await pushSubscription(makeReq({ method: 'POST', body: { secret, enabled: false } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(db.docs.has('pushSubscriptions/' + id), false);
});

test('sendTestPush sends a notification payload and data copy', async () => {
  const secret = 'c'.repeat(64);
  const id = require('node:crypto').createHash('sha256').update(secret).digest('hex');
  db.docs.set('pushSubscriptions/' + id, { enabled: true, fcmToken: 'fcm-token-abcdefghijklmnop' });
  sentMessages.length = 0;

  const res = makeRes();
  await sendTestPush(makeReq({ method: 'POST', body: { secret } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(sentMessages.length, 1);
  assert.ok(sentMessages[0].notification.title);
  assert.equal(sentMessages[0].data.tag, 'tempo-test');
  assert.equal(sentMessages[0].webpush, undefined, 'no relative-icon webpush payload');
});

test('sendTestPush explains when reminders are off', async () => {
  const res = makeRes();
  await sendTestPush(makeReq({ method: 'POST', body: { secret: 'd'.repeat(64) } }), res);
  assert.equal(res.statusCode, 409);
});

test('sendTestPush surfaces the FCM error code', async () => {
  const secret = '9'.repeat(64);
  const id = require('node:crypto').createHash('sha256').update(secret).digest('hex');
  db.docs.set('pushSubscriptions/' + id, { enabled: true, fcmToken: 'bad-token' });

  const res = makeRes();
  await sendTestPush(makeReq({ method: 'POST', body: { secret } }), res);
  assert.equal(res.statusCode, 502);
  assert.equal(JSON.parse(res.body).code, 'messaging/registration-token-not-registered');
});

test('sendReminders is idempotent and deletes dead tokens', async () => {
  const now = new Date();
  const key = now.toISOString().slice(0, 10);
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const good = 'e'.repeat(64);
  const goodId = require('node:crypto').createHash('sha256').update(good).digest('hex');
  const dead = 'f'.repeat(64);
  const deadId = require('node:crypto').createHash('sha256').update(dead).digest('hex');

  db.docs.set('pushSubscriptions/' + goodId, {
    enabled: true,
    fcmToken: 'fcm-token-abcdefghijklmnop',
    timeZone: 'UTC',
    lead: 0,
    events: [{ id: 'e5', title: 'Focus', date: key, start: minutes, end: Math.min(1439, minutes + 30), repeat: 'once' }],
  });
  db.docs.set('pushSubscriptions/' + deadId, {
    enabled: true,
    fcmToken: 'bad-token',
    timeZone: 'UTC',
    lead: 0,
    events: [{ id: 'e6', title: 'Stale', date: key, start: minutes, end: Math.min(1439, minutes + 30), repeat: 'once' }],
  });
  sentMessages.length = 0;

  const first = makeRes();
  await sendReminders(makeReq({ method: 'GET' }), first);
  assert.equal(first.statusCode, 200);
  assert.equal(JSON.parse(first.body).sent, 1);
  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0].notification.title, 'Time for Focus');
  assert.equal(db.docs.has('pushSubscriptions/' + deadId), false, 'dead token removed');

  const second = makeRes();
  await sendReminders(makeReq({ method: 'GET' }), second);
  assert.equal(second.statusCode, 200);
  assert.equal(JSON.parse(second.body).sent, 0);
  assert.equal(sentMessages.length, 1, 'no duplicate send');
});

test('sendReminders keeps a subscription when FCM rejects the payload', async () => {
  const now = new Date();
  const key = now.toISOString().slice(0, 10);
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const secret = 'a'.repeat(64);
  const id = require('node:crypto').createHash('sha256').update(secret).digest('hex');

  db.docs.set('pushSubscriptions/' + id, {
    enabled: true,
    fcmToken: 'bad-payload-token',
    timeZone: 'UTC',
    lead: 0,
    events: [{ id: 'e7', title: 'Payload', date: key, start: minutes, end: Math.min(1439, minutes + 30), repeat: 'once' }],
  });
  sentMessages.length = 0;

  const res = makeRes();
  await sendReminders(makeReq({ method: 'GET' }), res);
  assert.equal(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.equal(body.failed, 1);
  assert.equal(body.invalid, 0);
  const stored = db.docs.get('pushSubscriptions/' + id);
  assert.ok(stored, 'valid device is not deleted for a payload error');
  assert.match(stored.lastError, /messaging\/invalid-argument/);
});
