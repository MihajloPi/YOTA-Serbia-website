# YOTA Serbia Scheduler

[![License: GPL v3](https://img.shields.io/badge/license-GPLv3-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%3E%3D20.19-339933)
[![Repository](https://img.shields.io/badge/github-MihajloPi%2FYOTA--Serbia--website-181717?logo=github)](https://github.com/MihajloPi/YOTA-Serbia-website)

A booking website for the shared Serbian callsigns **YT26YOTA** and **YU26YOTA** during **December YOTA Month** ([events.ham-yota.com](https://events.ham-yota.com/)). It replaces the Google Form and the hand-maintained calendar: young Serbian operators register, pick 30-minute blocks on a live calendar, get confirmation and reminder emails, subscribe to a live calendar feed and send their log to the organiser afterwards.

Callsigns, year, bands, modes and dates are not in the code: they live in [`config/event.json`](config/event.json), so the site is reused every year by editing one file.

## Features

**Booking**
- Two live calendars (one per callsign) that update in every open browser through WebSocket.
- Blocks of 30 minutes, always stored in **UTC**; a UTC / local-time toggle changes only the display. Booking window: 1 December 00:00 UTC up to (not including) 1 January 00:00 UTC, enforced by the server.
- One booking = **one or more bands and one or more modes** (no limit on combinations). Bands show their frequency in MHz. Combinations that other operators already hold are greyed out in the dialog and update live; start and end can be dragged, tapped, or typed.
- Conflict rule: the same callsign + band + mode cannot be taken twice in a block. Different callsign, band or mode may overlap. One operator may hold several bands and modes on one callsign at once, but not both callsigns at the same time.
- Blocks are drawn from the exact band/mode pairs that were booked (no invented cross products); very large bookings get a compact "14 bands · 8 modes" marker.
- **12-hour cancel lock**: operators can cancel or trim a block until 12 h before it starts (`cancelLockHours`); the administrator is never locked.
- **Live ICS subscription** per callsign (webcal link, copy button, Google Calendar link). There is deliberately no file download, because a downloaded copy would go stale.
- "My slots" page with totals, trimming/cancelling, full band/mode lists, and the account settings.

**Accounts and security**
- Registration needs a Serbian callsign (`YT`/`YU`, configurable), first and last name, a **verified email** and a password.
- **Every login emails a 6-digit security code**; the browser can then be **remembered for 90 days** (never for the admin account). "Sign out of all devices" is in My slots.
- Only strictly necessary cookies: `yota_sid` (session), `yota_lc` (code step), `yota_td` (remembered browser), `yota_prefs` (settings). A one-time notice explains them; no tracking, no analytics.
- **Names are private**: visible only to their owner and the administrator, never in the public calendar, API, ICS, gallery or live updates.
- A single reserved **admin account** (`admin`, codes go to `ADMIN_EMAIL`) edits and creates bookings, adds public notes, moderates users, the gallery and the logs, and exports bookings as CSV.

**After the operating time**
- **Send log**: ADIF (`.adi`, `.adif`) or Cabrillo (`.log`, `.cbr`) up to 5 MB, forwarded to the administrator by email and kept for download.
- **48-hour log rule** with reminders at +24 h, +36 h and +47 h; a missed deadline is a strike, **three in a row** pause booking for that account (login and log sending still work, the admin can unban). Strikes and bans belong to the event year: a new year starts clean.
- A "your session starts in one hour" email and a confirmation for every booking.
- **QSL gallery**: public, managed by the administrator, images re-encoded and stripped of metadata.

**Interface**
- **Serbian (Latin)**, **Hungarian** and **English**; a first visit is always Serbian. Emails you trigger from a page follow that page's language; reminders use the language saved in My slots.
- **Light / dark / system** theme. Mobile-first and keyboard accessible; animations respect `prefers-reduced-motion`.
- All styling lives in `web/src/theme/` and can be replaced without touching the logic or the database.

> Screenshots are not included in the repository yet.

## Quick start (development)

Requires Node.js 20.19 or newer (22 LTS recommended; developed on Node 26).

```bash
git clone https://github.com/MihajloPi/YOTA-Serbia-website.git
cd YOTA-Serbia-website
npm ci
npm run dev          # API on :3000 and the Vite dev server on :5173 (proxies /api); never sends real mail
```

In development, emails are captured instead of sent: they are printed to the server console and, with `MAIL_DEV=true`, available at `GET /api/dev/outbox?to=<email>&kind=<kind>` where `kind` is one of `verify`, `login`, `reset`, `booking`, `start-reminder`, `reminder`, `strike`, `ban`, `ban-admin`, `log` (the `secret` field holds the code or token). That endpoint does not exist in production.

```bash
npm test                          # Vitest: rules, API, migrations, schema, SQL injection, reminders, i18n, theme contrast
npx playwright install chromium   # once
npm run test:e2e                  # Playwright end to end, own server on :3200
npm run typecheck
npm run build && npm start        # production-like run on http://localhost:3000
```

## Installation on Linux (Debian / Ubuntu)

### Option A: Docker + Caddy (recommended)

```bash
sudo apt update && sudo apt install -y git docker.io docker-compose
sudo systemctl enable --now docker
git clone https://github.com/MihajloPi/YOTA-Serbia-website.git
cd YOTA-Serbia-website
cp .env.example .env          # set SESSION_SECRET, ADMIN_EMAIL, PUBLIC_URL (https!), DOMAIN and the SMTP_* mail settings
nano config/event.json        # check callsigns, allowedPrefixes, year and dates
sudo docker-compose up -d --build
```

The app listens on port 3000 **inside** the container only; only Caddy on ports 80 and 443 is reachable. Caddy obtains HTTPS certificates automatically and starts once the app reports healthy (a `502` in the first seconds is normal). The image runs with `NODE_ENV=production`, so **the container refuses to start without SMTP settings and a real `SESSION_SECRET`**.

**DNS and HTTPS.** Point an `A` (and `AAAA`) record of your domain at the server, forward ports 80 and 443 to it, and make `DOMAIN` and `PUBLIC_URL` agree:

| Situation | `.env` |
|---|---|
| Public site with automatic HTTPS | `DOMAIN=your.domain`, `PUBLIC_URL=https://your.domain` |
| Plain http on a LAN or by IP address | `DOMAIN=:80`, `PUBLIC_URL=http://<server-ip>` (an `https://` `PUBLIC_URL` sets Secure cookies that browsers refuse to send over http) |
| Local trial | `DOMAIN=localhost` |

After **every** change to `.env` run `sudo docker-compose up -d --force-recreate`. If a secret was ever pasted into a chat, issue or screenshot, rotate it (`openssl rand -hex 48` for `SESSION_SECRET`; revoke the old Google app password). More in [docs/troubleshooting.md](docs/troubleshooting.md).

### Option B: Bare metal with systemd

```bash
sudo apt update && sudo apt install -y git curl build-essential python3 sqlite3
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
sudo git clone https://github.com/MihajloPi/YOTA-Serbia-website.git /opt/YOTA-Serbia-website
sudo chown -R $USER /opt/YOTA-Serbia-website && cd /opt/YOTA-Serbia-website
cp .env.example .env && nano .env     # SESSION_SECRET, ADMIN_EMAIL, PUBLIC_URL (https!), SMTP_*, TRUST_PROXY=true, HOST=127.0.0.1
nano config/event.json
npm ci && npm run build               # the server runs TypeScript through tsx; only the web app is built
npm start                             # test run on http://localhost:3000
```

`/etc/systemd/system/yota.service`:

```ini
[Unit]
Description=YOTA Serbia Scheduler
After=network.target

[Service]
Environment=NODE_ENV=production
WorkingDirectory=/opt/YOTA-Serbia-website
EnvironmentFile=/opt/YOTA-Serbia-website/.env
ExecStart=/usr/bin/npm start
Restart=always
User=yota

[Install]
WantedBy=multi-user.target
```

```bash
sudo useradd -r -m yota && sudo chown -R yota /opt/YOTA-Serbia-website
sudo systemctl daemon-reload && sudo systemctl enable --now yota
```

Put a reverse proxy (Caddy or nginx) in front for HTTPS; it must pass WebSocket upgrades on `/api/live` and set `X-Forwarded-For`. Keep `HOST=127.0.0.1` and set `TRUST_PROXY=true` **only** in that setup (one proxy hop). **The server must run continuously**: reminders and deadlines are processed once a minute by the app itself.

### Firewall

```bash
sudo ufw allow 22 && sudo ufw allow 80 && sudo ufw allow 443 && sudo ufw enable
```

### Email through Gmail (app password)

Google no longer accepts the normal password for SMTP:

1. In the Google account of the sending mailbox turn on **2-Step Verification**.
2. Open <https://myaccount.google.com/apppasswords>, name it e.g. `YOTA scheduler`, click Create and copy the 16-character password.
3. In the server's private `.env` set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, `SMTP_USER=your-sending-mailbox@gmail.com`, `SMTP_PASS=<the app password>` and `MAIL_FROM="YOTA Serbia <your-sending-mailbox@gmail.com>"`. Never commit `.env`.
4. Restart and register a test account; the code should arrive.

A normal Gmail mailbox sends roughly 500 messages a day, and every login sends a code, so the app limits mails per account, IP and address and keeps a daily budget for login codes (`LOGIN_MAIL_DAILY_LIMIT`, default 250). Mail sending never blocks a booking.

### First setup of the administrator

1. Put your mailbox in `.env` as `ADMIN_EMAIL` and start the app.
2. **Register the admin account right after the first deploy.** Open the site, choose Sign up, type `admin` as the callsign and a password (the email field is hidden; the code goes only to `ADMIN_EMAIL`).
3. Enter the 6-digit code in the same browser. Once verified, `admin` can never be registered again.

Until then the pending registration can be replaced by anyone who reaches the site, the per-address mail cap of 5 per hour also covers the admin setup mails, and the per-callsign login lockout applies to `admin` too. Details in [docs/admin-guide.md](docs/admin-guide.md).

## Configuration

| Where | What |
|---|---|
| `config/event.json` | `year`, `callsigns`, `allowedPrefixes`, `bands` (name + optional MHz), `modes`, `startUtc`, `endUtc`, `cancelLockHours` |
| `SESSION_SECRET` | Long random string; required in production |
| `ADMIN_EMAIL` | Receives admin codes, reset links, new logs and ban notices; never shown on the site |
| `PUBLIC_URL`, `DOMAIN` | Public address (use `https://`) and Caddy site address |
| `SMTP_*`, `MAIL_FROM` | Outgoing mail; without them production refuses to start (unless `MAIL_DEV=true`, trials only) |
| `TRUST_PROXY`, `HOST`, `PORT` | Reverse-proxy and listening settings |
| `DB_PATH`, `GALLERY_DIR`, `LOG_DIR` | Data locations (all inside the data directory by default) |

All variables are listed in [`.env.example`](.env.example) and [docs/configuration.md](docs/configuration.md).

### Yearly rotation

Edit `config/event.json` (`year`, `callsigns`, `startUtc`, `endUtc`) and restart. Earlier years stay in the database but are not shown; strikes and bans are counted per year, so everybody starts clean.

### Backups

Back up the **whole data directory**: the database, `gallery/` and `logs/`. They are not in git. With Docker all three live in the `yota-data` volume (`/data`):

```bash
sudo docker run --rm -v yota-serbia-website_yota-data:/data -v "$PWD":/backup debian tar czf /backup/yota-data.tar.gz -C /data .
```

(check the volume name with `docker volume ls`). Bare metal, in a root crontab:

```bash
0 3 * * * sqlite3 /opt/YOTA-Serbia-website/data/yota.sqlite ".backup '/opt/yota-backups/yota-$(date +\%F).sqlite'"
5 3 * * * tar czf /opt/yota-backups/files-$(date +\%F).tar.gz -C /opt/YOTA-Serbia-website/data --ignore-failed-read gallery logs
```

### Updating

```bash
cd /opt/YOTA-Serbia-website
git pull && sudo -u yota -H sh -c 'npm ci && npm run build' && sudo systemctl restart yota
# Docker: git pull && sudo docker-compose up -d --build
```

Database migrations run automatically and never delete data (hand-written, see docs/development.md).

## Project structure

```
config/event.json      yearly settings
server/src/            Fastify API, SQLite, booking rules, mail, reminders, ICS (routes/ = HTTP)
server/test/           Vitest: rules, API, migrations, reminders
web/src/               React app: pages/, components/, lib/, i18n/ (sr-Latn, hu, en), styles/
web/src/theme/         ALL theming: tokens (theme.css), art, snow, pre-paint script
e2e/                   Playwright end-to-end tests
docs/                  user, admin, configuration, architecture, development, troubleshooting
Dockerfile, docker-compose.yml, Caddyfile, .env.example
```

## Security notes

- Passwords are hashed with scrypt; sessions, login challenges and remembered browsers are stored only as hashes. Cookies are httpOnly (except the readable settings cookie, never used for authorisation).
- Login needs the emailed code; limits apply per IP, callsign, address and day. State-changing requests must be JSON (or a raw upload type a cross-site form cannot send).
- Uploads are authorised before the body is read, size-limited, type-checked; images are re-encoded; logs are never served inline.
- Strict content security policy, no third-party scripts or fonts.
- Never commit `.env`, SQLite files or the data directory.

## Documentation

[User guide](docs/user-guide.md) | [Admin guide](docs/admin-guide.md) | [Configuration](docs/configuration.md) | [Architecture](docs/architecture.md) | [Development](docs/development.md) | [Troubleshooting](docs/troubleshooting.md)

## License

[GNU General Public License v3.0](LICENSE).

## Credits

Built for the Serbian YOTA team and the young operators of December YOTA Month. The Christmas and radio artwork is original, generic and contains no logos or trademarks (see `web/src/theme/CREDITS.md`). Fastify, React, Vite, better-sqlite3, sharp and nodemailer do the heavy lifting.
