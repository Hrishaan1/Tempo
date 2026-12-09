# Tempo

Tempo is a calm, mobile-first time-block planner. It helps you *make room* for the things that matter — homework, study, rest, and everything in between — by protecting a slice of your day for each one.

The app is a single static page: no build step, no framework, no dependencies. Schedule data lives in your browser.

## The idea

- **Stock your day before it happens.** Plan time blocks from 7 AM to 10 PM on an animated, swipeable-day timeline.
- **A color for every kind of time.** Each block gets a mood: homework `peach`, study `lilac`, reset `aqua`, activity `lime`.
- **Build it into your routine.** Blocks can repeat daily, every weekday, or weekly — and you can edit or skip a single day without breaking the series.
- **Room to breathe.** A weekly summary tracks how much time is protected (and how much is left to just be you).

## Features

- Animated date carousel: picks slide smoothly so the chosen day lands on the lime marker, with previous/next day navigation and a "Today" button
- Time-block timeline with a live "now" indicator and overlap column layout
- Add/edit composer with title, start/end time, color, and repeat rule
- Recurring event exceptions: edit a single occurrence, delete a single day, or delete the whole series
- Weekly "time protected" summary with a mini bar chart
- Overlap detection so simultaneous blocks stack in side-by-side columns
- Hover animations (desktop) and tap/press feedback (all devices)
- Responsive: a phone-first single column on small screens, plus a side panel of weekly insights on wide screens
- Offline-first: schedules persist in `localStorage` and the app installs as a PWA
- Day templates: save a day's blocks as a named template, then apply it to any day — added alongside, or in place of, what is already planned
- Import/export JSON backups and a one-click demo schedule
- Optional cross-device sync via Google sign-in and Firestore

## Running locally

Serve the folder as a static site. From inside `/Tempo`:

```
python3 -m http.server 8080
```

Open <http://localhost:8080>.

The PWA installs and works offline when served over HTTP(S) — just use the install icon in your browser.

## Cloud sync (optional)

Tempo runs fully offline by default. To enable cross-device sync:

1. Copy `firebase-config.example.js` to `firebase-config.js` and fill in your Firebase web-app settings.
2. Enable **Google** sign-in and create a **Firestore** database in the Firebase console.
3. Load the rules in `firestore.rules` (each user can only touch their own `users/{uid}/schedule/main` document).
4. Add your deployment domain to **Authentication > Settings > Authorized domains**.

Then, from any screen, open settings and **Continue with Google**. If both local and cloud schedules exist, Tempo asks which to keep. Changes save to Firestore in real time while `localStorage` stays as the offline cache.

## Reminders (notifications)

Tempo can nudge you before each time block starts. There are two delivery paths behind the same **Settings → Remindless** switch:

- **Chromium (Android; desktop Chrome/Edge)** — the Notification Triggers API schedules reminders **on-device**, so they fire while Tempo is closed and offline.
- **Everything else, including an installed iOS Home Screen app** — the server sends a real push through Firebase Cloud Messaging. iOS has no local background scheduler, so this is the only way reminders arrive when the app is closed.

1. Open **Settings → Remindless**, flip on **Remind me before blocks**, and allow notifications.
2. Pick a lead time: at start, or 5 / 15 / 30 minutes before.
3. Tap **Send a test notification** to verify the whole path. On iPhone, lock the screen after tapping to see the push arrive.
4. On iPhone/iPad you must first use **Share → Add to Home Screen** and open Tempo from that icon. Safari tabs (and Google sign-in popups) do not support web push.

### How the closed-app push path works

- The device creates a random 256-bit capability secret in `localStorage` (`tempo.pushsub.v1`). Only `sha256(secret)` is used as the Firestore document id in the top-level `pushSubscriptions` collection, so the plaintext secret never reaches the server.
- `POST /api/pushSubscription` stores the FCM token, lead time, IANA time zone, and a sanitized snapshot of the schedule. No sign-in is required, which is what makes this work inside an installed iOS app where Google OAuth is unavailable.
- Every schedule change re-posts the snapshot (debounced). Turning reminders off deletes the subscription.
- `GET|POST /api/sendReminders` scans subscriptions, compares the current **wall-clock time in the device's time zone** with upcoming blocks (30-minute catch-up window), claims each reminder in a transaction, then sends it. Overlapping runs cannot double-send. Invalid FCM tokens are deleted automatically.
- `/api/sendReminders` is scheduled by `.github/workflows/send-reminders.yml` every ~5 minutes. Set `REMINDER_CRON_SECRET` in Vercel and the matching `TEMPO_REMINDER_CRON_SECRET` GitHub secret to require `Authorization: Bearer …`. The endpoint is idempotent, so it is safe to call from Vercel Cron, Firebase Functions (`functions/index.js`), or a manual curl.

### One-time setup

1. **Vercel env** — add `FIREBASE_SERVICE_ACCOUNT` (service-account JSON). The Apple Calendar route already uses it.
2. **Firebase** — enable **Cloud Messaging** and the **Firebase Cloud Messaging API** for project `tempo-67a44`. `firebase-config.js` already contains the web app config and VAPID key.
3. **Scheduler** — enable Actions on the repo. The bundled workflow calls `https://tempo-scheduler.vercel.app/api/sendReminders`. GitHub pauses scheduled workflows after long repo inactivity; re-enable it if reminders stop.
4. **Firestore rules** — `pushSubscriptions` is server-only. The existing rules already deny clients; the Admin SDK (Vercel) bypasses them. See `firestore.rules`.

Files: `notifications.js` (client engine, token + capability sync, local checks), `firebase-messaging-sw.js` (push display + offline-scheduled reminders), `api/pushSubscription.js`, `api/sendReminders.js`, `api/sendTestPush.js`, `functions/reminders.js` (shared sender), `functions/index.js` (optional Firebase Function wrapper).

**Note:** `new Notification()` does not work on iOS Safari. All reminders are shown via `ServiceWorkerRegistration.showNotification()`, which is why the service worker is required.

## Apple Calendar feed (one-way)

Tempo can publish a private iCalendar feed that Apple Calendar subscribes to, so
time blocks and all-day notes stay in sync **from Tempo → Apple Calendar**
without manual export.

How it works:

- Open **Settings → Apple Calendar → Create subscription link** (Google sign-in
  required, since the feed is generated server-side from your Firestore
  schedule).
- Tempo generates a high-entropy, per-user bearer token. Only its SHA-256 hash
  is stored (in `calendarSubscriptions/{hash}` and a private marker under
  `users/{uid}/integrations/appleCalendar`); the plaintext link is shown once and
  cached only on that device.
- Copy the link into **Calendar → File → New Calendar Subscription…** (macOS) or
  **Settings → Calendar → Accounts → Add Account → Other → Add Subscribed
  Calendar** (iOS/iPadOS).
- **Revoke** deletes the lookup record; the old URL immediately returns 404.
  Generate a fresh link at any time.

The feed is regenerated on every request from the current schedule:

- `functions/calendar.js` — pure feed logic (recurrence expansion, floating
  local times, escaping, VEVENT/UID generation). Shared by both backend paths.
- `api/` — Vercel serverless routes: `createAppleCalendarToken`,
  `revokeAppleCalendarToken`, and `appleCalendarFeed` (plus `_firebaseAdmin.js`
  / `_http.js` helpers). These use the Firebase Admin SDK.
- `calendar.js` — the Settings sheet in the web app, which calls `/api/…`.
- `firebase.js` — exposes `getIdToken()` so the page can authenticate those
  calls with the signed-in user's Firebase ID token.

> The old Firebase Cloud Functions version (in `functions/index.js`) still exists
> but is **not deployed** — it would require the Blaze plan. The Vercel routes
> above give the same behaviour on the free Hobby plan.

Notes:

- Recurring blocks are expanded into individual occurrences with **stable,
  per-date UIDs** (a rolling ~1-month look-back / ~1-year look-ahead window,
  capped at 8000 events). Edits keep the UID and update details; deletions
  simply disappear on the next refresh.
- Times are emitted as **floating** local times because the schedule stores
  local wall-clock minutes with no IANA zone; this preserves the intended local
  time across daylight-saving changes. All-day items use `VALUE=DATE`.
- Apple Calendar chooses its own refresh cadence (the feed requests ~15 min via
  `X-PUBLISHED-TTL`), so changes are not instant.

Deploying the backend on Vercel (free, no billing account):

1. Create a Firebase **service-account key**: Firebase console → Project
   settings → Service accounts → **Generate new private key**. This is free; it
   just lets the API routes read/write Firestore with admin rights.
2. Add the whole JSON (single line is fine) as a Vercel project environment
   variable named `FIREBASE_SERVICE_ACCOUNT` — Settings → Environment Variables —
   for Production (and Preview, if you want to test there). Do **not** commit it
   (`.env` / `.env.* ` are gitignored).
3. Push the repo (Vercel builds the `/api/*.js` routes and installs
   `firebase-admin` + `ical-generator` from the root `package.json`). No
   `vercel.json` is needed. To test locally:
   ```
   npm install
   vercel env pull
   vercel dev
   ```
4. On the same domain as the app, the feed URL is now
   `https://tempo-scheduler.vercel.app/api/appleCalendarFeed?token=…`, and the
   "Create subscription link" button hits `/api/createAppleCalendarToken` with
   the signed-in user's ID token.

Notes:

- No Firestore rules change: the `calendarSubscriptions` index is only ever
  touched by the Admin SDK, and each user can only read/write their own
  `users/{uid}/**` data.
- If the site is ever served from a different origin, set
  `window.TEMPO_CALENDAR_API_BASE` to the app origin before `calendar.js`
  loads.

## How data flows

- **Events** are time blocks with a color, repeat rule, and optional per-date overrides/exclusions.
- **Overrides** (`edit this day`) change one occurrence's title, time, or color without touching the rest of a series.
- **Exclusions** (`delete this day`) skip a single occurrence by date.
- **Exports** write the full schedule — including overrides and exclusions — to a JSON backup you can re-import anytime.