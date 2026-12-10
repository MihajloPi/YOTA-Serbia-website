# Architecture

One Node.js process serves the API, the WebSocket and the built front end. Data is in SQLite plus two folders for files.

- **Server:** Fastify 5, TypeScript run with `tsx`, better-sqlite3, nodemailer, sharp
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
| `bookings` | one row per 30-minute block, with note |
| `gallery` | QSL card images and captions |
| `logs`, `log_receipts` | uploaded logs and proof of upload |
| `operating_sessions`, `start_reminders` | reminder and strike state |
| `app_meta` | internal values |

## Booking rules

Rules are in `server/src/bookingRules.ts` and enforced on the server.

- Blocks are aligned to :00 or :30 UTC, inside the event window.
- Conflict: same callsign, band, mode and time. One operator cannot overlap themselves.
- Multi-block changes are all-or-nothing.
- Operators cannot cancel a block that has started or starts within `cancelLockHours`.

## API

| Area | Endpoints |
|---|---|
| Auth | `/api/auth/*`, `/api/me`, `/api/me/{password,lang,name}` |
| Config, health | `GET /api/config`, `GET /api/health` |
| Bookings | `GET/POST /api/bookings`, `DELETE /api/bookings/:id`, `POST /api/bookings/cancel`, `GET /api/my/bookings` |
| Feeds, live | `GET /api/calendar/:station.ics`, `WS /api/live` |
| Gallery | `GET /api/gallery`, `GET /api/gallery/files/:name` |
| Logs | `POST /api/logs`, `GET /api/my/logs`, `GET /api/my/log-status` |
| Admin | `/api/admin/{users,bookings,gallery,logs}` and `GET /api/admin/bookings.csv` |

Times are ISO-8601 UTC. Errors are JSON with a stable `code` that the front end translates.

## Reminders

`server/src/reminders.ts` runs at start and every 60 seconds. State is kept in the database, so a restart does not repeat messages. A strike requires a final reminder that was actually sent.

## Security and privacy

- httpOnly, SameSite=Lax session cookies; `Secure` with an `https://` `PUBLIC_URL`
- Rate limits on login, mail and uploads
- Uploaded images are checked and re-encoded; logs are only downloadable by the admin
- Names are returned only to their owner and the admin
- Secrets live only in `.env`
