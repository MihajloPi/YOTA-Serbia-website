# Configuration

## Event settings: `config/event.json`

| Key | Meaning |
|---|---|
| `year` | Event year; bookings are stored per year |
| `callsigns` | The shared callsigns, e.g. `YT26YOTA`, `YU26YOTA` |
| `allowedPrefixes` | Operator prefixes that may sign up (`YT`, `YU`) |
| `bands`, `modes` | Choices in the booking dialog |
| `startUtc`, `endUtc` | Booking window |
| `cancelLockHours` | Hours before a block starts when operators can no longer cancel it (default 12) |

Restart the app after changing the file.

### New year

Change `year`, `callsigns`, `startUtc` and `endUtc`, then restart. Earlier years stay in the database and are not shown. Strikes and bans carry over; clear them on the Admin page if you want a fresh start.

## Server settings: `.env`

Copy `.env.example` to `.env`. **Never commit `.env`.**

| Variable | Meaning |
|---|---|
| `SESSION_SECRET` | Long random string; required in production |
| `ADMIN_EMAIL` | Receives admin codes, reset links, logs and ban notices; never shown on the site |
| `PUBLIC_URL` | Public `https://` address; used in email links and for Secure cookies |
| `PORT`, `HOST` | Where the app listens |
| `TRUST_PROXY` | `true` only behind your own reverse proxy |
| `DB_PATH`, `GALLERY_DIR`, `LOG_DIR` | Data locations |
| `CONFIG_PATH` | Location of `event.json` |
| `DOMAIN` | Domain served by Caddy (Docker) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Outgoing mail |
| `MAIL_DEV` | Log mail instead of sending it; never on a public server |

For Gmail app passwords see "Email setup" in the [main README](../README.md).

## Emails sent

Confirmation code, password reset link, booking confirmation, "one hour before" notice, log reminders, ban notices, and new-log notices to the administrator. All are in the recipient's chosen language (Serbian, Hungarian or English) and end with a note that they were generated automatically.

Reminders are processed once a minute by the app, so the server must run continuously.
