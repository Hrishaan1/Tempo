/*  POST /api/sendTestPush
 *
 *  Sends a real FCM push to the device that owns this capability secret, so the
 *  user can verify the whole path (Vercel → FCM → APNs/web push → service worker).
 *  Body: { secret, title?, body? }
 */
'use strict';

const crypto = require('crypto');
const { getDb, getMessaging } = require('./_firebaseAdmin.js');
const { sendJson } = require('./_http.js');
const { rateLimited } = require('./_rateLimit.js');
const reminders = require('../functions/reminders.js');

const secretPattern = /^[a-f0-9]{64}$/;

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
  if (rateLimited(req, 30, 60 * 1000)) {
    res.setHeader('Retry-After', '60');
    return sendJson(res, 429, { error: 'Too many requests' });
  }

  const body = readBody(req);
  const secret = String(body.secret || '');
  if (!secretPattern.test(secret)) {
    return sendJson(res, 400, { error: 'Invalid device capability.' });
  }

  const id = crypto.createHash('sha256').update(secret).digest('hex');
  let sub;
  try {
    const snap = await getDb().collection('pushSubscriptions').doc(id).get();
    sub = snap.exists ? snap.data() : null;
  } catch (err) {
    console.error('sendTestPush lookup error:', (err && err.message) || err);
    return sendJson(res, 500, { error: 'Could not look up this device.' });
  }

  if (!sub || sub.enabled !== true || typeof sub.fcmToken !== 'string' || !sub.fcmToken) {
    return sendJson(res, 409, { error: 'Turn reminders on first, then try again.' });
  }

  const title = String(body.title || 'Tempo reminder test').slice(0, 120);
  const text = String(body.body || 'Push is working. Reminders can arrive while Tempo is closed.').slice(0, 180);

  try {
    await getMessaging().send(Object.assign(
      { token: sub.fcmToken },
      reminders.testMessage(title, text)
    ));
    return sendJson(res, 200, { ok: true });
  } catch (err) {
    const code = (err && err.code) || 'send-failed';
    console.error('sendTestPush send error:', code, (err && err.message) || err);
    return sendJson(res, 502, { error: 'Could not send the test notification.', code });
  }
};
