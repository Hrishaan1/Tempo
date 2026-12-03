/*  GET/POST /api/sendReminders
 *
 *  Scans device push subscriptions and sends any reminders that have come due.
 *  This endpoint is intentionally idempotent: a transaction claims each reminder
 *  before FCM is called, so overlapping scheduler runs cannot double-send.
 *
 *  Schedule it with the included GitHub Actions workflow (works every ~5 min on
 *  a public repo without Blaze). Vercel Cron/Schedules or Firebase Cloud
 *  Functions also work. If REMINDER_CRON_SECRET is set, requests must carry it
 *  as `Authorization: Bearer <secret>`.
 */
'use strict';

const { getDb, getMessaging } = require('./_firebaseAdmin.js');
const { sendJson } = require('./_http.js');
const { rateLimited } = require('./_rateLimit.js');
const reminders = require('../functions/reminders.js');

function authorized(req) {
  const expected = process.env.REMINDER_CRON_SECRET;
  if (!expected) return true;
  const header = String((req.headers && (req.headers.authorization || req.headers.Authorization)) || '');
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return !!match && match[1] === expected;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return sendJson(res, 405, { error: 'Method not allowed' });
  }
  if (!authorized(req)) {
    return sendJson(res, 401, { error: 'Unauthorized' });
  }
  if (rateLimited(req, 60, 60 * 1000)) {
    res.setHeader('Retry-After', '60');
    return sendJson(res, 429, { error: 'Too many requests' });
  }

  try {
    const summary = await reminders.sendDue(getDb(), getMessaging(), Date.now());
    res.setHeader('Cache-Control', 'no-store');
    return sendJson(res, 200, { ok: true, ...summary });
  } catch (err) {
    console.error('sendReminders error:', (err && err.message) || err);
    return sendJson(res, 500, { error: 'Could not send reminders.' });
  }
};

module.exports.config = { maxDuration: 60 };
