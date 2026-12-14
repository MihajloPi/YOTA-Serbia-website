# Configuration

## Event settings: `config/event.json`

| Key | Meaning |
|---|---|
| `year` | Event year; bookings are stored per year |
| `callsigns` | The shared callsigns, e.g. `YT26YOTA`, `YU26YOTA` |
| `allowedPrefixes` | Operator prefixes that may sign up (`YT`, `YU`) |
| `bands` | Choices in the booking dialog. Each entry is a name (`"20m"`) or `{ "name": "20m", "mhz": "14" }`; the optional `mhz` text is shown as "20m (14 MHz)" in dialogs, details, legend, My slots and emails (the calendar block keeps the short "20m"). Satellite has no frequency. |
| `modes` | Choices in the booking dialog |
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
| `WEB_ROOT` | Optional: directory of the built web app (default `web/dist`); used by the e2e run for a private build |
| `ADMIN_EMAIL` | Receives admin codes, reset links, logs and ban notices; never shown on the site |
| `PUBLIC_URL` | Public `https://` address; used in email links and for Secure cookies |
| `PORT`, `HOST` | Where the app listens |
| `TRUST_PROXY` | `true` only behind your own reverse proxy |
| `DB_PATH`, `GALLERY_DIR`, `LOG_DIR` | Data locations |
| `CONFIG_PATH` | Location of `event.json` |
| `DOMAIN` | Domain served by Caddy (Docker) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Outgoing mail |
| `LOGIN_MAIL_DAILY_LIMIT` | Daily cap (default 250) on login security-code emails, so sign-up and reset mails still fit in the mailbox quota |
| `MAIL_DEV` | Log mail instead of sending it; never on a public server |

`DOMAIN` and `PUBLIC_URL` must agree: `DOMAIN=your.domain` + `PUBLIC_URL=https://your.domain` for a public site, or `DOMAIN=:80` + `PUBLIC_URL=http://<server-ip>` for plain http on a LAN. Under Docker `HOST` is ignored and port 3000 is not published. After editing `.env`: `docker-compose up -d --force-recreate`. `MAIL_FROM` must contain an address (`"Name <address>"`). More in [troubleshooting](troubleshooting.md).

For Gmail app passwords see "Email setup" in the [main README](../README.md).

## Emails sent

Confirmation code, login security code (on every login), password reset link, booking confirmation, "one hour before" notice, log reminders, ban notices, and new-log notices to the administrator. Mails you trigger from a page (booking confirmation, password reset, new codes) use the language of that page; reminders and warnings use the language saved in the account area. Both are Serbian, Hungarian or English and end with a note that they were generated automatically.

Reminders are processed once a minute by the app, so the server must run continuously.

## Cookies and remembered browsers

`yota_sid` (session, 30 days), `yota_lc` (emailed-code step, Max-Age 30 minutes while the code itself is valid 10 minutes, Path /api/auth/login), `yota_td` (remembered browser, 90 days, httpOnly, SameSite=Lax, Secure when PUBLIC_URL is https; only a hash is stored in `trusted_devices`, max 10 per user, never for the admin account) and `yota_prefs` (settings, 365 days, readable by the page, validated on read, never used for authorization). Nothing here is configurable; all are strictly functional.
