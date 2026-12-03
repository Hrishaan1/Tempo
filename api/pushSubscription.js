/*  POST /api/pushSubscription
 *
 *  Registers or updates this device for background reminders. The device holds
 *  a random 256-bit capability secret; only its SHA-256 hash is used as the
 *  Firestore document id, so the plaintext secret never leaves the device.
 *  No sign-in is required, which is what makes reminders work inside an
 *  installed iOS Home Screen app where Google OAuth is unavailable.
 *
 *  Body: { secret, enabled, token, lead, timeZone, tzOffset, events }
 *  Sending { secret, enabled: false } removes the subscription.
 */
'use strict';

const crypto = require('crypto');
const { getDb, serverTimestamp } = require('./_firebaseAdmin.js');
const { sendJson } = require('./_http.js');
const { rateLimited } = require('./_rateLimit.js');
const reminders = require('../functions/reminders.js');

const secretPattern = /^[a-f0-9]{64}$/;

function hashSecret(secret) {
  return crypto.createHash('sha256').update(secret).digest('hex');
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch (err) { return {}; }
  }
  return {};
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendJson(res, 405, { error: 'Method not allowed' });
  }
  if (rateLimited(req, 120, 60 * 1000)) {
    res.setHeader('Retry-After', '60');
    return sendJson(res, 429, { error: 'Too many requests' });
  }

  const body = readBody(req);
  const secret = String(body.secret || '');
  if (!secretPattern.test(secret)) {
    return sendJson(res, 400, { error: 'Invalid device capability.' });
  }

  const id = hashSecret(secret);
  const ref = getDb().collection('pushSubscriptions').doc(id);

  if (body.enabled === false) {
    try {
      await ref.delete();
      return sendJson(res, 200, { ok: true, enabled: false });
    } catch (err) {
      console.error('pushSubscription delete error:', (err && err.message) || err);
      return sendJson(res, 500, { error: 'Could not update reminders.' });
    }
  }

  const token = String(body.token || '');
  if (token.length < 20 || token.length > 4096) {
    return sendJson(res, 400, { error: 'Missing push token.' });
  }
  const lead = Math.max(0, Math.min(1440, Number(body.lead) || 0));
  const tzOffset = Number(body.tzOffset);
  const timeZone = typeof body.timeZone === 'string' ? body.timeZone.slice(0, 80) : '';
  const events = reminders.sanitizeEvents(body.events);

  try {
    await ref.set({
      enabled: true,
      fcmToken: token,
      lead,
      timeZone,
      tzOffset: Number.isFinite(tzOffset) ? tzOffset : 0,
      events,
      updatedAt: serverTimestamp()
    }, { merge: true });
    return sendJson(res, 200, { ok: true, enabled: true });
  } catch (err) {
    console.error('pushSubscription save error:', (err && err.message) || err);
    return sendJson(res, 500, { error: 'Could not save reminders.' });
  }
};

module.exports.hashSecret = hashSecret;
