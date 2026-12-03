/*  Best-effort in-memory throttle for public API routes.
 *  Serverless instances are ephemeral, so this is a burst softener rather than
 *  a hard quota. Real limits come from the platform. IPs are hashed, never logged.
 */
'use strict';

const crypto = require('crypto');

const buckets = new Map();

function rateLimited(req, max, windowMs) {
  const raw = String((req.headers && req.headers['x-forwarded-for']) || req.ip || 'unknown')
    .split(',')[0].trim();
  const key = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
  const now = Date.now();
  const recent = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  recent.push(now);
  buckets.set(key, recent);
  if (buckets.size > 5000) buckets.clear();
  return recent.length > max;
}

module.exports = { rateLimited };
