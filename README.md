# YOTA Serbia Scheduler

Scheduling website for the shared Serbian YOTA callsigns (**YT26YOTA** and **YU26YOTA**) during December YOTA Month ([events.ham-yota.com](https://events.ham-yota.com/)).

Young operators register with their **Serbian callsign** (prefixes `YT` / `YU`, set in `config/event.json` as `allowedPrefixes`), a **required email address** and a password. A 6-digit code is emailed to confirm the address; the account cannot log in or book until it is confirmed. **Every later login also emails a fresh 6-digit security code** (see "Email setup"). They then book, trim or cancel their operating periods in **30-minute UTC blocks** (one band, one or more modes) and receive a confirmation email for every booking. Each callsign has its own live calendar with a UTC / local-time toggle, and a live subscription feed (webcal link, copy button, Google Calendar link; deliberately no file download, because a downloaded copy would go stale as people book and cancel).

- The whole UI and all emails are available in **Serbian (Latin script)**, **Hungarian** and **English**. Every first-time visitor sees Serbian, whatever the browser language; the SR / HU / EN switch in the header is remembered and, for logged-in users, saved to the account (emails follow the saved language).
- **Light and dark mode**: follows the device setting until the visitor picks Light or Dark in the header (System returns to following the device).
- **Gallery** of received QSL cards (public; only the admin uploads, edits and deletes).
- **Send log**: verified operators upload ADIF (`.adi`, `.adif`) or Cabrillo (`.log`, `.cbr`) files, up to 5 MB, to the site administrator, who downloads them from the Admin page (a copy is also emailed to `ADMIN_EMAIL`).
- **Administrator**: the reserved account `admin` edits, creates and deletes any booking, adds public notes to booked times, moderates users, the gallery and the logs.
- Forgot password: an emailed single-use link (30 minutes) sets a new password and signs out all sessions.
- Bookings are allowed only from **1 December 00:00 UTC to 31 December 23:59 UTC**.
- Operators may overlap in time freely on different callsigns, bands or modes. A booking is rejected only if the same callsign, band **and** mode are already taken in that block. One operator may hold several bands and modes on the same callsign at once (one booking with several bands and modes, no limit on combinations), but cannot be on both callsigns at the same time. The booking dialog greys out combinations other operators already hold. Bands in `config/event.json` may carry their frequency (`{"name":"20m","mhz":"14"}`).
- All visual theming lives in `web/src/theme/`, so the look can be changed without touching the database or logic.
- Callsigns, year, bands, modes and dates live in `config/event.json`, so they are changed every year without code edits.

> Status: implemented (calendar, booking, live updates, ICS feeds, admin, gallery, log upload, three languages, light/dark). Docker/Caddy files are provided but have not been run on the development machine.

## Documentation

See the [`docs`](docs/README.md) folder: [user guide](docs/user-guide.md), [admin guide](docs/admin-guide.md), [configuration](docs/configuration.md), [architecture](docs/architecture.md), [development](docs/development.md).

## Names, reminders and the log rule

- **Names**: registration asks for first and last name (1-50 letters, spaces, hyphens, apostrophes). Only the user and the site administrator can see them (Admin: users, bookings, logs, CSV export); they never appear in the calendar, public API, ICS feeds, gallery or live updates. Accounts created earlier must add a name (My slots) before booking. Emails greet by first name.
- **Cancelling**: operators can cancel or trim a 30-minute block only up to 12 hours before that block starts (`cancelLockHours` in `config/event.json`; exactly 12 hours ahead is still allowed), never once it has started. A selection containing a locked block cancels nothing. Booking inside that time is allowed, with a warning. The administrator can always cancel or edit.
- **Session** = one operator's back-to-back 30-minute blocks on one station callsign.
- **One hour before a session** the operator gets a "set up your station" email (not when they booked less than an hour ahead; never after the start).
- **Logs are due 48 hours after a session ends.** Reminders go out at +24 h, +36 h and +47 h. One upload covers all of the operator's already started sessions on that station.
- **Three missed deadlines in a row** pause booking: future bookings are cancelled and the operator and `ADMIN_EMAIL` are emailed. The operator can still log in and send logs. Late logs are accepted but remove nothing. On the Admin page the administrator can unban (clears all strikes) or remove the latest strike. The admin account is exempt.
- If the final reminder could not be sent, or was sent late because the server was down, there is no strike without a successful final reminder and a further 24 hours. Sessions that ended before this version first started are ignored.
- **The server must run continuously**: reminders and deadlines are processed once a minute by the app itself (no cron job). After downtime it sends only what is still useful.

Every email ends with a note that it was generated automatically by the website, with `PUBLIC_URL`.

## Stack

Node.js 22 LTS recommended; 20.19 or newer is required (only Node 26 was tested). Gallery images are processed with `sharp` (prebuilt binaries). Stack: Fastify (TypeScript, run via tsx) + SQLite (better-sqlite3) + WebSocket; React + Vite front end (plain CSS design tokens) served by the same process.

## Privacy and cookies

Only strictly necessary cookies are used (`yota_sid`, `yota_lc`, `yota_td`, `yota_prefs`); no analytics, tracking or advertising. After the emailed code is entered once, that browser is remembered for 90 days (never for the admin account). Details in `docs/user-guide.md`.

## Installation on Linux (Debian / Ubuntu)

### Option A: Docker (recommended)

```bash
sudo apt update && sudo apt install -y git docker.io docker-compose-plugin
sudo systemctl enable --now docker
git clone https://github.com/<your-account>/YOTA-Serbia-website.git
cd YOTA-Serbia-website
cp .env.example .env          # set SESSION_SECRET, ADMIN_EMAIL, PUBLIC_URL (https!), DOMAIN and the SMTP_* mail settings
nano config/event.json        # check callsigns, allowedPrefixes, year and dates
sudo docker compose up -d --build
```

The app listens on port 3000 **inside** the container only: compose does not publish it to the host (`expose`, not `ports`), so only Caddy on ports 80 and 443 is reachable. Caddy (in `docker-compose.yml`) sets `X-Forwarded-For`; compose sets `TRUST_PROXY=true` for the app (only safe because nothing but Caddy can reach it) and forces `HOST=0.0.0.0` inside the container, so `HOST` in `.env` is ignored under Docker. Caddy starts once the app reports healthy; after `up` wait about 10 seconds (a `502` in the first moments is normal).

`DOMAIN` and `PUBLIC_URL` must agree:

| Situation | `.env` |
|---|---|
| Public site with automatic HTTPS | `DOMAIN=your.domain`, `PUBLIC_URL=https://your.domain`; forward router ports 80 and 443 to the server |
| Plain http on a LAN or by IP address | `DOMAIN=:80`, `PUBLIC_URL=http://<server-ip>` (Caddy then answers any host name or IP with no certificate; an `https://` `PUBLIC_URL` would set Secure cookies that browsers refuse to send over http, so nobody could log in) |
| Local trial | `DOMAIN=localhost` (HTTPS with a local certificate; plain http redirects to it) |

After **every** change to `.env` run `sudo docker compose up -d --force-recreate` (editing the file alone changes nothing; variables already set in your shell override `.env`, check with `echo "[$DOMAIN]"`). Browsers cache the `308` redirect to https that Caddy sent earlier: use a private window or forget the site. Something not working? See [docs/troubleshooting.md](docs/troubleshooting.md).

If a secret has ever been pasted into a chat, an issue or a screenshot, rotate it: a new `SESSION_SECRET` (`openssl rand -hex 48`; this signs everyone out) and a new Google app password (revoke the old one). The image runs with `NODE_ENV=production`, so **the container refuses to start without SMTP settings and a real `SESSION_SECRET`** (see "Email setup").

### Option B: Bare metal with systemd

```bash
# 1. Prerequisites (build tools are only needed if better-sqlite3 has no prebuilt binary for your Node)
sudo apt update && sudo apt install -y git curl build-essential python3 sqlite3
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

# 2. Get the code
sudo git clone https://github.com/<your-account>/YOTA-Serbia-website.git /opt/YOTA-Serbia-website
sudo chown -R $USER /opt/YOTA-Serbia-website
cd /opt/YOTA-Serbia-website

# 3. Configure
cp .env.example .env
nano .env                     # SESSION_SECRET, ADMIN_EMAIL, PORT, DB_PATH, PUBLIC_URL (https!), SMTP_*, TRUST_PROXY=true, HOST=127.0.0.1
nano config/event.json

# 4. Build (the server runs TypeScript directly through tsx; only the web app is built)
npm ci
npm run build

# 5. Test run
npm start                     # http://localhost:3000
```

Run as a service, `/etc/systemd/system/yota.service`:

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

Put a reverse proxy (Caddy or nginx) in front for HTTPS; it must pass WebSocket upgrades on `/api/live` and set `X-Forwarded-For`. Keep `HOST=127.0.0.1` so only the proxy can reach the app, and set `TRUST_PROXY=true` **only** in that setup (with the default `false` the real socket address is used for rate limits, so a spoofed `X-Forwarded-For` cannot bypass them; if you set it true while the app is directly reachable, rate limiting can be bypassed).

> **PUBLIC_URL**: use `https://...`. Only an `https://` value turns on the `Secure` cookie flag; with `http://` session cookies are sent without it. It is also the base of the links in emails.

## First setup of the administrator

1. Put your mailbox in `.env` as `ADMIN_EMAIL` and start the app.
2. **Immediately after the first start**, open the site, choose "Registruj se" / "Sign up", type `admin` as the callsign and a password (the email field is hidden; any address sent by a client is ignored).
3. A 6-digit code is emailed to `ADMIN_EMAIL` only. Enter it in the same browser: the code works only together with the browser that registered, so nobody else's registration attempt can be activated with your code. If you receive a code you did not request, do not enter it; register again yourself.
4. Once verified, `admin` can never be registered again. "Forgot password" for `admin` also mails `ADMIN_EMAIL`.

The admin account does not operate on air (it cannot book for itself) and it cannot create user accounts: operators register themselves; the admin can reset their passwords, delete them and manage their bookings. Upgrading from an older version turns every previous admin into a normal user (`ADMIN_CALLSIGN` is no longer used).

## Email setup

The site sends: the 6-digit confirmation code, the login security code, the password-reset link, the booking confirmation, the "one hour before" notice, log reminders, strike and ban notices and, to `ADMIN_EMAIL`, new radio logs and bans. It uses SMTP through nodemailer (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` in `.env`). Email sending never blocks or fails a booking: errors are only logged.

- **Not configured** (development): emails are printed to the server console, including the codes, and a loud warning is logged at startup.
- **Production** (`NODE_ENV=production`) without SMTP: the server **refuses to start**, unless `MAIL_DEV=true` (then mail is only logged, never delivered; for trials only).

### Sending through a Gmail mailbox (Google app password)

Google no longer accepts the normal account password for SMTP. Create an *app password*:

1. In the Google account of the sending mailbox turn on **2-Step Verification** (Security > How you sign in to Google).
2. Open <https://myaccount.google.com/apppasswords> (search "App passwords" in the account page if the link is not shown), name it e.g. `YOTA scheduler` and click Create.
3. Copy the 16-character password Google shows (spaces do not matter).
4. In the server's private `.env` set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, `SMTP_USER=<the mailbox address>`, `SMTP_PASS=<the app password>` and `MAIL_FROM="YOTA Serbia <the mailbox address>"`. Never commit `.env`.
5. Restart the app and register a test account: the confirmation code should arrive. Gmail limits a normal mailbox to roughly 500 messages per day; the app also limits mails per IP and per address.

`MAIL_FROM` must contain an address, e.g. `MAIL_FROM="YOTA Serbia <the mailbox address>"`; a bare display name is refused by the mail server. If it has no address the server falls back to `SMTP_USER` and logs a warning at startup. Docker Compose removes the surrounding quotes of `.env` values; the app also strips them, so both work.

**Every login sends one email.** After a correct callsign and password the site emails a fresh 6-digit security code (valid 10 minutes, 5 tries, a new code can be requested after 60 seconds); the session starts only when it is entered. This stops bots from guessing passwords and means the login mails count against the mailbox quota. Limits per account, per IP and per address keep this bounded, and a daily total for login codes (`LOGIN_MAIL_DAILY_LIMIT`, default 250) always leaves room for sign-up and password-reset mails. The admin code goes to `ADMIN_EMAIL`. Accounts that existed before email became mandatory and have no verified email keep the password-only login until they add one.

## Callsigns

Only Serbian callsigns are accepted: `YT` or `YU` (list in `config/event.json` > `allowedPrefixes`), one digit, 1-4 letters (for example `YU1ABC`, `YT7XY`). Case and surrounding spaces are normalised; Cyrillic/Unicode lookalikes, other countries, and suffixes such as `/P` are rejected with a clear message, on the server and in the UI. The only exception is the reserved username `admin`.

## Accounts that existed before email became mandatory

On upgrade they are marked "legacy": they can still log in but see a banner and must add and confirm an email before they can book (existing bookings stay). Duplicate emails in old data are cleared by the migration (the earlier account keeps it). Existing accounts whose callsign is not `YT`/`YU` can no longer log in (their owners must sign up again with a Serbian callsign).

## Running the server

### Firewall

```bash
sudo ufw allow 22 && sudo ufw allow 80 && sudo ufw allow 443 && sudo ufw enable
```

### Backups

Back up the **whole data directory**: the database, `gallery/` (QSL images) and `logs/` (submitted radio logs). They are not in git. With Docker all three live in the `yota-data` volume (`/data`); for example `sudo docker run --rm -v yota-serbia-website_yota-data:/data -v "$PWD":/backup debian tar czf /backup/yota-data.tar.gz -C /data .` (check the volume name with `docker volume ls`). Bare metal:

```bash
sudo mkdir -p /opt/yota-backups   # once
# nightly SQLite backup (sudo crontab -e); with Docker the database is in the yota-data volume (/data/yota.sqlite)
0 3 * * * sqlite3 /opt/YOTA-Serbia-website/data/yota.sqlite ".backup '/opt/yota-backups/yota-$(date +\%F).sqlite'"
5 3 * * * tar czf /opt/yota-backups/files-$(date +\%F).tar.gz -C /opt/YOTA-Serbia-website/data --ignore-failed-read gallery logs
```

### Updating

```bash
cd /opt/YOTA-Serbia-website
sudo -u yota -H sh -c 'git pull && npm ci && npm run build' && sudo systemctl restart yota
# Docker: git pull && sudo docker compose up -d --build
```

## New year rotation

Edit `config/event.json` (`year`, `callsigns`, `startUtc`, `endUtc`) and restart. Previous years' bookings stay in the database and are not shown in the new calendars.

## Development

```bash
npm ci
npm run dev        # never sends real mail; API on :3000 + Vite dev server on :5173 (proxies /api)
npm test           # unit + API tests (Vitest)
npx playwright install chromium   # once
npm run test:e2e   # Playwright end-to-end (own server on :3200)
npm run typecheck

# production-like run on one port
npm run build && npm start   # http://localhost:3000
```

### Reading emails and codes while developing or testing

`npm test`, `npm run test:e2e` and `npm run dev` force the in-memory/console mail transport (`SMTP_HOST=""`, `MAIL_DEV=true`), and the tests do not read `.env` at all, so a real SMTP password there is never used by them. `npm start` loads `.env` automatically and **does** send real mail when SMTP is filled in. Without SMTP settings every email is printed to the server console (look for `[MAIL:DEV]`). With `MAIL_DEV=true` (and `NODE_ENV` not `production`) the server also exposes `GET /api/dev/outbox?to=<email>&kind=verify|reset|booking`, returning the captured mails with the code/token in `secret`. That endpoint does not exist in production, whatever the environment says. Never expose a `MAIL_DEV=true` server publicly.

`RATE_LIMIT_RELAX=<n>` (test only, ignored when `NODE_ENV=production`) multiplies the generic per-IP limits so the e2e suite can create many accounts.

## Languages

Dictionaries are in `web/src/i18n/` (`en.ts` is the key source, `sr-latn.ts` Serbian Latin, `hu.ts` Hungarian); a test checks all have the same keys and placeholders. Serbian and Hungarian address the reader informally. The Hungarian text has not yet been proofread by a native speaker. The server returns stable error `code`s and the client translates them. To add Serbian Cyrillic later: add `sr-cyrl.ts` typed `Record<Key, string>` and one entry in `LANGUAGES` in `web/src/i18n/index.tsx`.

## Theme

All theming is in `web/src/theme/` (light and dark tokens, the pre-paint script `theme-init.js`, SVG/CSS art: Christmas trees, wreaths, holly, mistletoe, baubles, candy canes, string lights, handheld/base/mobile transceivers, microphone, Yagi; snow and radio-wave components). The app only reaches theme components through `web/src/lib/themeSlots.tsx`, which tolerates any missing export, so a replacement theme only has to provide the CSS token set (`theme-init.js` is optional: without it the build serves a small default that follows the device; `--gradient-accent: none` is fine) (see [docs/development.md](docs/development.md#themes)). Nothing in the database or API depends on it. All artwork is original, generic stylised drawings with no logos or trademarks; see `web/src/theme/CREDITS.md`.

## License

See [LICENSE](LICENSE).
