# YOTA Serbia Scheduler

Scheduling website for the shared Serbian YOTA callsigns (**YT26YOTA** and **YU26YOTA**) during December YOTA Month ([events.ham-yota.com](https://events.ham-yota.com/)).

Young operators register with their callsign and a password, then book or cancel their operating periods in **30-minute UTC blocks** (band + mode). Each callsign has its own live calendar with a UTC / local-time toggle, and a subscribable `.ics` feed for Google Calendar.

- Bookings are allowed only from **1 December 00:00 UTC to 31 December 23:59 UTC**.
- Operators may overlap in time freely on different callsigns, bands or modes. A booking is rejected only if the same callsign, band **and** mode are already taken in that block. One operator cannot hold two overlapping bookings.
- All visual theming lives in `web/src/theme/`, so the look can be changed without touching the database or logic.
- Callsigns, year, bands, modes and dates live in `config/event.json`, so they are changed every year without code edits.

> Status: implemented (calendar, booking, live updates, ICS feeds, admin). Docker/Caddy files are provided but have not been run on the development machine.

## Stack

Node.js 22 LTS (only Node 26 was tested; 20+ is expected to work) + Fastify (TypeScript, run via tsx) + SQLite (better-sqlite3) + WebSocket; React + Vite front end (plain CSS design tokens) served by the same process.

## Installation on Linux (Debian / Ubuntu)

### Option A: Docker (recommended)

```bash
sudo apt update && sudo apt install -y git docker.io docker-compose-plugin
sudo systemctl enable --now docker
git clone https://github.com/<your-account>/YOTA-Serbia-website.git
cd YOTA-Serbia-website
cp .env.example .env          # set SESSION_SECRET, ADMIN_CALLSIGN, PUBLIC_URL
nano config/event.json        # check callsigns, year and dates
sudo docker compose up -d --build
```

The app listens on port 3000 inside the container; Caddy (in `docker-compose.yml`) provides automatic HTTPS for the domain set in `.env`.

### Option B: Bare metal with systemd

```bash
# 1. Prerequisites (build tools are only needed if better-sqlite3 has no prebuilt binary for your Node)
sudo apt update && sudo apt install -y git curl build-essential python3 sqlite3
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

# 2. Get the code
git clone https://github.com/<your-account>/YOTA-Serbia-website.git
cd YOTA-Serbia-website

# 3. Configure
cp .env.example .env
nano .env                     # SESSION_SECRET, ADMIN_CALLSIGN, PORT, DB_PATH, PUBLIC_URL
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

Put a reverse proxy (Caddy or nginx) in front for HTTPS; it must pass WebSocket upgrades on `/api/live`. Register the `ADMIN_CALLSIGN` account yourself right after the first start: that user becomes the admin.

### Firewall

```bash
sudo ufw allow 22 && sudo ufw allow 80 && sudo ufw allow 443 && sudo ufw enable
```

### Backups

```bash
# nightly SQLite backup (crontab -e); with Docker the database is in the yota-data volume (/data/yota.sqlite)
0 3 * * * sqlite3 /opt/YOTA-Serbia-website/data/yota.sqlite ".backup '/opt/yota-backups/yota-$(date +\%F).sqlite'"
```

### Updating

```bash
git pull && npm ci && npm run build && sudo systemctl restart yota
# Docker: git pull && sudo docker compose up -d --build
```

## New year rotation

Edit `config/event.json` (`year`, `callsigns`, `startUtc`, `endUtc`) and restart. Previous years' bookings stay in the database and are not shown in the new calendars.

## Development

```bash
npm ci
npm run dev        # API on :3000 + Vite dev server on :5173 (proxies /api)
npm test           # unit + API tests (Vitest)
npx playwright install chromium   # once
npm run test:e2e   # Playwright end-to-end (starts its own server on :3200)
npm run typecheck

# production-like run on one port
npm run build && npm start   # http://localhost:3000
```

## Theme

All theming is in `web/src/theme/` (tokens, SVG/CSS art, snow and radio-wave components). Replace that folder's contents (keep the exports in `index.ts` and the token names) to re-skin the site; nothing in the database or API depends on it. Artwork is original; see `web/src/theme/CREDITS.md`.

## License

See [LICENSE](LICENSE).
