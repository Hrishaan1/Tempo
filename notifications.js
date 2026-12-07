/*  Tempo notifications — local reminders + background push.
 *
 *  Two delivery paths share one settings switch:
 *  - Chromium with Notification Triggers schedules reminders on-device and
 *    fires them while Tempo is closed and offline.
 *  - Everything else (notably an installed iOS Home Screen app) receives a
 *    real push from the server. iOS has no local background scheduler, so the
 *    server is the only way reminders can arrive when the app is closed.
 *
 *  Background push deliberately does not require Google sign-in. The device
 *  mints a random capability secret; the server stores only its hash plus an
 *  FCM token and a snapshot of the schedule, which is exactly what an installed
 *  iOS web app can do without an OAuth popup.
 */
window.TempoNotifications = (function () {
  'use strict';

  var KEY = 'tempo.notify.v1';
  var NOTED_KEY = 'tempo.notified.v1';
  var PUSH_KEY = 'tempo.pushsub.v1';
  var BUILD = 'push-3';
  var HORIZON = 14;        /* days of reminders sent to the service worker */
  var MAX_TRIGGERS = 40;   /* Chromium stops showing scheduled notifications past ~100 */
  var CHECK_MS = 20000;    /* local reminder poll while Tempo is open */
  var SYNC_DELAY = 800;    /* coalesce rapid schedule edits */
  var MIN = 60000;

  var pad = function (n) { return String(n).padStart(2, '0'); };
  var dateKey = function (d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  var parseDate = function (k) { var p = k.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
  var todayKey = function () { return dateKey(new Date()); };
  var minsLabel = function (n) { var h = Math.floor(n / 60), m = n % 60; return (h % 12 || 12) + ':' + pad(m) + ' ' + (h >= 12 ? 'PM' : 'AM'); };
  var apiBase = function () { try { return location.origin; } catch (e) { return ''; } };

  var settings = loadSettings();
  var messaging = null;
  var fcmToken = null;
  var debounce = null;
  var pushBusy = false;
  var pushAgain = false;

  function loadSettings() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY) || 'null') || {};
      return { enabled: !!s.enabled, lead: Number(s.lead) >= 0 ? Number(s.lead) : 0 };
    } catch (e) { return { enabled: false, lead: 0 }; }
  }

  function saveSettings() {
    try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch (e) {}
  }

  function notifySupported() {
    return typeof Notification !== 'undefined';
  }

  function pushSupported() {
    return notifySupported() &&
      ('serviceWorker' in navigator) &&
      ('PushManager' in window);
  }

  function isStandalone() {
    try {
      if (window.navigator && window.navigator.standalone === true) return true;
      if (!window.matchMedia) return false;
      var modes = ['standalone', 'minimal-ui', 'window-controls-overlay'];
      for (var i = 0; i < modes.length; i++) {
        try {
          if (window.matchMedia('(display-mode: ' + modes[i] + ')').matches) return true;
        } catch (e) {}
      }
      return false;
    } catch (e) { return false; }
  }

  function setStatus(msg) {
    var el = document.getElementById('notifyStatus');
    if (el) el.textContent = msg || '';
  }

  function installHint() {
    var ua = String(navigator.userAgent || '');
    var iOS = /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (iOS) return 'On iPhone or iPad, add Tempo to your Home Screen first, then open it from there.';
    if (/Macintosh/.test(ua)) return 'On macOS, add Tempo to your Dock from Safari’s File menu (Add to Dock), then open it from there.';
    return 'This browser can’t receive web push. Try Chrome, Edge, or an installed app window.';
  }

  function friendlyError(err) {
    var msg = String((err && err.message) || err || '');
    var code = String((err && err.code) || '');
    var withCode = function (text) {
      return code && text.indexOf(code) === -1 ? text + ' [' + code + ']' : text;
    };
    if (msg === 'unsupported') {
      return isStandalone()
        ? 'This device couldn’t start push notifications. Try closing and reopening Tempo from your Home Screen or Dock.'
        : installHint();
    }
    if (msg === 'permission' || /permission-blocked|permission denied/i.test(msg) || /permission-blocked/i.test(code)) {
      return 'Notifications are blocked. Allow them in your device settings for Tempo.';
    }
    if (msg === 'vapid') return 'Push isn’t configured for this build.';
    if (msg === 'secret') return 'This browser can’t create a secure reminder token.';
    if (/failed-serviceworker-registration/i.test(code)) {
      return withCode('The reminder service worker did not start. Close and reopen Tempo, then try again.');
    }
    if (/token-subscribe-failed|token-subscribe-no-token|token-subscribe-no-push-set/i.test(code)) {
      return withCode('Push registration was rejected. Close and reopen Tempo, then try again.');
    }
    if (/unsupported-browser|not supported|unsupported/i.test(msg) || /unsupported-browser/i.test(code)) return installHint();
    if (/failed to fetch|networkerror|load failed/i.test(msg)) return 'Couldn’t reach the server. Check your connection and try again.';
    return withCode(msg || 'Something went wrong.');
  }

  /* ---- local reminder checker ---- */

  function supportsTriggers() {
    return typeof Notification !== 'undefined' &&
      'showTrigger' in Notification.prototype &&
      typeof self.TimestampTrigger !== 'undefined';
  }

  /* The service worker owns offline reminders on browsers that can schedule them. */
  function swHandlesReminders() {
    return supportsTriggers() &&
      ('serviceWorker' in navigator) &&
      !!navigator.serviceWorker.controller;
  }

  function occurs(e, k) {
    if (e.date === k) return true;
    if (e.date > k || e.repeat === 'once') return false;
    if (e.excludedDates && e.excludedDates.indexOf(k) !== -1) return false;
    var a = parseDate(e.date), b = parseDate(k);
    return e.repeat === 'daily'
      || (e.repeat === 'weekdays' && b.getDay() > 0 && b.getDay() < 6)
      || (e.repeat === 'weekly' && a.getDay() === b.getDay());
  }

  function occurrencesForDay(k) {
    var app = window.TempoApp;
    if (!app || !app.getState()) return [];
    var events = app.getState().events || [];
    return events.filter(function (e) { return occurs(e, k); }).map(function (e) {
      var o = e.overrides && e.overrides[k];
      if (!o) return e;
      var r = Object.assign({}, e, o);
      if (o.start === undefined || o.end === undefined) { r.start = e.start; r.end = e.end; }
      if (o.title === undefined) r.title = e.title;
      r.id = e.id; r.date = e.date; r.repeat = e.repeat;
      return r;
    });
  }

  function occurrenceTime(k, start) {
    return parseDate(k).getTime() + start * MIN;
  }

  function computeTriggers(now) {
    var list = [];
    outer:
    for (var d = 0; d < HORIZON; d++) {
      var k = dateKey(new Date(Date.now() + d * 86400000));
      var recs = occurrencesForDay(k);
      for (var i = 0; i < recs.length; i++) {
        var time = occurrenceTime(k, recs[i].start) - settings.lead * MIN;
        if (time <= now) continue;
        list.push({
          tag: 'tempo-' + recs[i].id + '-' + k,
          id: recs[i].id,
          title: recs[i].title,
          body: minsLabel(recs[i].start) + ' \u2013 ' + minsLabel(recs[i].end),
          time: time,
          icon: './favicon.svg',
          url: './'
        });
        if (list.length >= MAX_TRIGGERS) break outer;
      }
    }
    return list;
  }

  function syncTriggers() {
    var enabled = settings.enabled && notifySupported() && Notification.permission === 'granted';
    send({ type: 'TEMPO_TRIGGERS', enabled: enabled, triggers: enabled ? computeTriggers(Date.now()) : [] });
    checkDue();
  }

  function scheduleUpdate() {
    clearTimeout(debounce);
    debounce = setTimeout(function () {
      syncTriggers();
      syncPush();
    }, SYNC_DELAY);
  }

  function send(msg) {
    try {
      if (!('serviceWorker' in navigator)) return;
      if (navigator.serviceWorker.controller) { navigator.serviceWorker.controller.postMessage(msg); return; }
      navigator.serviceWorker.ready.then(function (reg) {
        if (reg.active) reg.active.postMessage(msg);
      }).catch(function () {});
    } catch (e) {}
  }

  function markNotified(key) {
    var list = (function () { try { return JSON.parse(localStorage.getItem(NOTED_KEY) || '[]'); } catch (e) { return []; } })();
    if (list.indexOf(key) !== -1) return false;
    list.push(key);
    while (list.length > 500) list.shift();
    try { localStorage.setItem(NOTED_KEY, JSON.stringify(list)); } catch (e) {}
    return true;
  }

  /* iOS Safari does not support the Notification constructor; persistent
     notifications must go through the service worker on every platform. */
  function showLocal(title, options) {
    options = options || {};
    var opts = {
      body: options.body || '',
      icon: options.icon || './favicon.svg',
      badge: options.badge || './favicon.svg',
      tag: options.tag || 'tempo',
      data: options.data || { url: './' }
    };
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then(function (reg) {
        return reg.showNotification(title, opts);
      }).catch(function () {
        try { new Notification(title, opts); } catch (e) {}
      });
      return;
    }
    try { new Notification(title, opts); } catch (e) {}
  }

  function checkDue() {
    if (!settings.enabled || !notifySupported() || Notification.permission !== 'granted') return;
    if (swHandlesReminders()) return;
    var now = Date.now(), k = todayKey(), recs = occurrencesForDay(k);
    for (var i = 0; i < recs.length; i++) {
      var start = occurrenceTime(k, recs[i].start);
      var trig = start - settings.lead * MIN;
      if (now < trig || now > start + 2 * MIN) continue;
      var nk = recs[i].id + '|' + k + '|' + settings.lead;
      if (!markNotified(nk)) continue;
      showLocal(recs[i].title, {
        body: minsLabel(recs[i].start) + ' \u2013 ' + minsLabel(recs[i].end),
        tag: 'tempo-' + recs[i].id + '-' + k
      });
    }
  }

  /* ---- background push ---- */

  function setupMessaging() {
    if (messaging) return messaging;
    try {
      if (typeof firebase === 'undefined' || !window.TEMPO_FIREBASE_CONFIG) return null;
      if (!firebase.messaging) return null;
      /* Do not gate on firebase.messaging.isSupported(): it has returned false
         on otherwise-capable installed iOS web apps. Let getToken decide. */
      messaging = firebase.messaging();
      messaging.onMessage(function (payload) {
        var d = payload && payload.data ? payload.data : {};
        showLocal(d.title || 'Tempo', {
          body: d.body || '',
          tag: d.tag || 'tempo-push',
          data: { url: d.url || './' }
        });
      });
    } catch (e) { messaging = null; }
    return messaging;
  }

  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        reject(new Error('Push registration timed out.'));
      }, ms);
      promise.then(function (value) {
        clearTimeout(timer);
        resolve(value);
      }, function (err) {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  function validVapid(key) {
    var normalized = String(key || '').replace(/=+$/, '');
    return normalized.length === 87 && /^B[A-Za-z0-9_-]{86}$/.test(normalized);
  }

  function ensureToken() {
    if (!pushSupported()) return Promise.reject(new Error('unsupported'));
    var m = setupMessaging();
    if (!m) return Promise.reject(new Error('unsupported'));
    var vapid = (window.TEMPO_FIREBASE_CONFIG || {}).vapidKey || '';
    if (!vapid) return Promise.reject(new Error('vapid'));
    if (!validVapid(vapid)) return Promise.reject(new Error('Push key looks malformed. Copy the Web Push certificate public key again.'));
    var token = navigator.serviceWorker.ready.then(function (reg) {
      return m.getToken({ vapidKey: vapid, serviceWorkerRegistration: reg });
    }).catch(function () {
      /* Some Safari builds reject the explicit registration even though the
         default one works, so retry before surfacing the error. */
      return m.getToken({ vapidKey: vapid });
    });
    return withTimeout(token, 25000).then(function (value) {
      if (!value) throw new Error('Push registration returned no token.');
      fcmToken = value;
      return value;
    });
  }

  function randomSecret() {
    try {
      var a = new Uint8Array(32);
      (window.crypto || window.msCrypto).getRandomValues(a);
      return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    } catch (e) { return null; }
  }

  function pushSecret() {
    try {
      var s = localStorage.getItem(PUSH_KEY);
      if (s && /^[a-f0-9]{64}$/.test(s)) return s;
      s = randomSecret();
      if (s) localStorage.setItem(PUSH_KEY, s);
      return s;
    } catch (e) { return null; }
  }

  function hasSecret() {
    try { return /^[a-f0-9]{64}$/.test(localStorage.getItem(PUSH_KEY) || ''); } catch (e) { return false; }
  }

  function localTimeZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; }
  }

  function postSubscription(enabled) {
    var secret = pushSecret();
    if (!secret) return Promise.reject(new Error('secret'));
    var body = { secret: secret, enabled: !!enabled };
    if (enabled) {
      if (!fcmToken) return Promise.reject(new Error('unsupported'));
      var app = window.TempoApp;
      var state = app && app.getState ? app.getState() : null;
      body.token = fcmToken;
      body.lead = settings.lead;
      body.timeZone = localTimeZone();
      body.tzOffset = new Date().getTimezoneOffset();
      body.events = state ? state.events : [];
    }
    return fetch(apiBase() + '/api/pushSubscription', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) throw new Error((data && data.error) || ('Request failed (' + res.status + ').'));
        return data;
      });
    });
  }

  function syncPush() {
    if (!settings.enabled) {
      if (hasSecret()) {
        postSubscription(false).then(function () {
          try { localStorage.removeItem(PUSH_KEY); } catch (e) {}
        }).catch(function () {});
      }
      return;
    }
    if (!notifySupported()) { setStatus(installHint()); return; }
    if (Notification.permission === 'denied') {
      setStatus('Notifications are blocked. Allow them in Settings → Notifications → Tempo.');
      return;
    }
    if (pushBusy) { pushAgain = true; return; }
    pushBusy = true;
    setStatus('Connecting background reminders… (' + BUILD + ')');
    ensureToken().then(function (token) {
      return postSubscription(true).then(function () { return token; });
    }).then(function (token) {
      var tail = token && token.length > 6 ? '…' + token.slice(-6) : '';
      setStatus('Reminders are on (' + BUILD + '). Push token ' + tail + '.');
    }).catch(function (err) {
      setStatus('Background push isn’t connected: ' + friendlyError(err));
    }).then(function () {
      pushBusy = false;
      if (pushAgain) { pushAgain = false; syncPush(); }
    });
  }

  /* ---- settings UI ---- */

  function renderUI() {
    var sw = document.getElementById('notifySwitch');
    var opts = document.getElementById('notifyOptions');
    var test = document.getElementById('notifyTest');
    if (sw) {
      sw.checked = !!settings.enabled;
      sw.disabled = !notifySupported();
    }
    if (opts) opts.hidden = !settings.enabled;
    if (test) test.hidden = !settings.enabled;
    if (!notifySupported() && !isStandalone()) {
      setStatus(installHint());
    }
  }

  function askPermission(done) {
    var settled = false;
    function finish(result) { if (settled) return; settled = true; done(result); }
    try {
      var result = Notification.requestPermission(finish);
      if (result && typeof result.then === 'function') {
        result.then(finish, function () { finish('denied'); });
      }
    } catch (e) { finish('denied'); }
  }

  function requestPermission() {
    if (!notifySupported()) {
      renderUI();
      return;
    }
    if (Notification.permission === 'granted') { enable(); return; }
    if (Notification.permission === 'denied') {
      setStatus('Notifications are blocked. Allow them in Settings → Notifications → Tempo.');
      renderUI();
      return;
    }
    askPermission(function (r) {
      if (r === 'granted') { enable(); return; }
      settings.enabled = false;
      saveSettings();
      var sw = document.getElementById('notifySwitch');
      if (sw) sw.checked = false;
      renderUI();
      syncTriggers();
      syncPush();
    });
  }

  function enable() {
    settings.enabled = true;
    saveSettings();
    renderUI();
    syncTriggers();
    syncPush();
  }

  function disable() {
    settings.enabled = false;
    saveSettings();
    renderUI();
    setStatus('Reminders are off.');
    syncTriggers();
    syncPush();
  }

  function sendTest() {
    if (!settings.enabled) { requestPermission(); return; }
    if (Notification.permission === 'denied') {
      setStatus('Notifications are blocked. Allow them in Settings → Notifications → Tempo.');
      return;
    }
    setStatus('Sending a real push test… (' + BUILD + ')');
    var secret = pushSecret();
    ensureToken().then(function () {
      return postSubscription(true);
    }).then(function () {
      return fetch(apiBase() + '/api/sendTestPush', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret: secret })
      });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var error = new Error((data && data.error) || ('Request failed (' + res.status + ').'));
          if (data && data.code) error.code = data.code;
          throw error;
        }
        return data;
      });
    }).then(function () {
      setStatus('Test push sent (' + BUILD + '). Lock your phone to see it arrive.');
    }).catch(function (err) {
      setStatus('Test push failed: ' + friendlyError(err));
    });
  }

  function setupUI() {
    var sw = document.getElementById('notifySwitch');
    var lead = document.getElementById('notifyLead');
    var test = document.getElementById('notifyTest');
    if (sw) {
      sw.onchange = function () {
        if (sw.checked) requestPermission();
        else disable();
      };
    }
    if (lead) {
      lead.value = String(settings.lead);
      lead.onchange = function () {
        settings.lead = Number(lead.value) || 0;
        saveSettings();
        syncTriggers();
        syncPush();
      };
    }
    if (test) test.onclick = sendTest;
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        scheduleUpdate();
        renderUI();
      }
    });
    setInterval(checkDue, CHECK_MS);
    renderUI();
    if (settings.enabled) {
      /* iOS can report Notification.permission as "default" for a moment after
         a Home Screen app reloads, so give it a beat before re-registering. */
      setTimeout(syncPush, 1200);
    }
  }

  function init() {
    setupMessaging();
    setupUI();
    syncTriggers();
  }

  function onAuthChanged(uid) {
    /* Subscriptions are device-scoped; auth changes just refresh the schedule. */
    if (uid) scheduleUpdate();
  }

  return {
    init: init,
    onAuthChanged: onAuthChanged,
    scheduleUpdate: scheduleUpdate,
    syncTriggers: syncTriggers,
    syncPush: syncPush,
    checkDue: checkDue,
    sendTest: sendTest,
    getSettings: function () { return settings; }
  };
})();
