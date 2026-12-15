# Architecture

One Node.js process serves the API, the WebSocket and the built front end. Data is in SQLite plus two folders for files.

- **Server:** Fastify 5, TypeScript run with `tsx`, better-sqlite3 with Drizzle ORM (typed queries; schema.ts only describes the tables), nodemailer, sharp
- **Front end:** React 19, Vite, plain CSS with design tokens
- **Deployment:** Docker with Caddy, or systemd behind a reverse proxy

## Layout

```
config/event.json   event settings
server/src/         app, rules, mail, reminders, routes/
server/test/        unit and API tests
web/src/            components, pages, lib, i18n, styles, theme
e2e/                Playwright tests
```

## Data model

| Table | Content |
|---|---|
| `users` | callsign, password hash (scrypt), email, name, role, language, ban state |
| `sessions` | hashed session tokens |
| `email_codes` | hashed verification codes and reset tokens |
| `bookings` | one row per 30-minute block **and mode** (a booking with several modes has several rows), with note |
| `login_challenges` | open login attempts: hashed challenge token, hashed browser binder, hashed 6-digit code, expiry, attempts |
| `gallery` | QSL card images and captions |
| `logs`, `log_receipts` | uploaded logs and proof of upload |
| `operating_sessions`, `start_reminders` | reminder and strike state |
| `app_meta` | internal values |

## Booking rules

Rules are in `server/src/bookingRules.ts` and enforced on the server.

- Blocks are aligned to :00 or :30 UTC, inside the event window.
- Conflict: same callsign, band, mode and time. One operator may hold several modes on the same callsign and band at once, but cannot overlap themselves on another band or callsign (checked in the application; the unique index on callsign + band + mode + slot stays as backstop).
- A booking carries 1 to 6 modes; all rows are written together or not at all. Spans merge by operator + callsign + band + set of modes + note.
- Multi-block changes are all-or-nothing.
- Operators cannot cancel a block that has started or starts within `cancelLockHours`.

## API

| Area | Endpoints |
|---|---|
| Auth | `/api/auth/*` (login is two steps: `/login` then `/login/verify`, with `/login/resend`), `/api/me`, `/api/me/{password,lang,name}` |
| Config, health | `GET /api/config`, `GET /api/health` |
| Bookings | `GET/POST /api/bookings`, `DELETE /api/bookings/:id`, `POST /api/bookings/cancel`, `GET /api/my/bookings` |
| Feeds, live | `GET /api/calendar/:station.ics`, `WS /api/live` |
| Gallery | `GET /api/gallery`, `GET /api/gallery/files/:name` |
| Logs | `POST /api/logs`, `GET /api/my/logs`, `GET /api/my/log-status` |
| Admin | `/api/admin/{users,bookings,gallery,logs}` and `GET /api/admin/bookings.csv` |

Cancelling an id that is missing or belongs to someone else gives the same `404 not_found`. Times are ISO-8601 UTC. Errors are JSON with a stable `code` that the front end translates.

## Reminders

`server/src/reminders.ts` runs at start and every 60 seconds. State is kept in the database, so a restart does not repeat messages. A strike requires a final reminder that was actually sent.

## Security and privacy

- httpOnly, SameSite=Lax session cookies; `Secure` with an `https://` `PUBLIC_URL`
- Rate limits on login, mail and uploads
- Uploaded images are checked and re-encoded; logs are only downloadable by the admin
- Names are returned only to their owner and the admin
- Secrets live only in `.env`

## Trusted devices and cookies (migration v8)

Table `trusted_devices(id, user_id, token_hash UNIQUE, created_at, last_used_at, expires_at, label)`. After `/api/auth/login/verify` (not for `admin`) a random 256-bit token is set as httpOnly cookie `yota_td` (90 days, SameSite=Lax, Secure with https) and stored hashed; `/api/auth/login` with the correct password and a cookie that matches an unexpired row of that same user creates the session without a code (and slides the expiry). Logout keeps it. Revoked on password change, reset, admin reset, ban and user delete; capped at 10 per user (oldest dropped); `POST /api/me/sign-out-everywhere` deletes sessions, challenges and devices. `yota_prefs` is a front-end-only settings cookie (whitelist: lang, theme, tz, station, band, modes; <= 500 bytes; `web/src/lib/prefs.ts`, read before paint by `theme-init.js`).

## Cancel, modes and zones (phone-tester round)

A slot is cancelled as a whole: the server expands cancel ids to every mode row of the same user, station and slot. Id caps: 8000 per cancel request, admin range 31 days x 48 x 6. Mode order follows `config.modes` everywhere (ICS summary, conflict messages, merged blocks). Zone labels are printed once as "(Zone, UTC+x)" (`zoneTag` in the web, `belgradeTag` in `server/src/format.ts`). An admin moving a session to the other station keeps the session's state (no new strike, no new mail). Oversize WebSocket frames log one warning, no stack trace.

## Clock, login language and static files (time-zone round)

The browser measures the offset to the server clock once from the "now" field of /api/config and uses it for every "now" (header clock, today line, past-slot greying, the under-12-hour warning); a device clock off by more than 2 minutes shows a warning. /api/auth/login and /api/auth/login/resend accept an optional lang (sr-Latn, hu, en) used only for the login-code email. A wrong or expired code never deletes the challenge by itself; it lives for 30 minutes so a new code can be requested. Unknown file-like paths (/assets/x.js, /favicon.ico) return 404; only extension-less routes fall back to index.html. The booking window is always described by its exclusive end ("1 Jan 00:00 UTC").

## Round 5

- Spans (`mergeBlocks` on the server, `mergeSpans` in `web/src/lib/spans.ts`) are built from the exact set of `(band, mode)` pairs of each slot; only slots with identical pair sets merge, so overlapping bookings never become a cross product. `groupPairs` groups bands that hold the same modes for display, ICS and emails.
- Emails triggered by a page action (booking confirmation, forgot password, resend, new email code, login code) use the validated `lang` sent with the request, else the account language. The account language changes only through `POST /api/me/lang` from the account area; login and the header switch never write it.
- Strikes, bans and sessions are scoped to `config.year`; bans are lifted automatically when the user has no uncleared strike in the current year.
- Any body announced larger than the route's limit gets a JSON 413 (the rest is drained); unknown `/api` paths (also percent-encoded) get JSON 404; `GET /api/bookings?station=` must be a configured callsign.
- Login code replaced by a newer sign-in in the same browser: 400 `code_replaced`.
