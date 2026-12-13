# Troubleshooting

Commands are for the Docker setup (`docker compose`), run in the project folder on the server. Replace `<server-ip>` and `your.domain` with your own values.

## The site does not open

1. **Port 3000 is not published, on purpose.** Only Caddy answers, on ports 80 and 443. Use `http://<server-ip>` or `https://your.domain`, not `:3000`. (`HOST` in `.env` is also ignored under Docker: compose forces `0.0.0.0` inside the container.)
2. **`DOMAIN` and `PUBLIC_URL` do not match your situation.** With `DOMAIN=localhost` Caddy serves HTTPS for `localhost` only and redirects http to https (`308`), which fails for an IP address (Firefox: `SSL_ERROR_INTERNAL_ERROR_ALERT`).
   - Plain http on a LAN: `DOMAIN=:80` and `PUBLIC_URL=http://<server-ip>`. `:80` makes Caddy answer any host name or IP without a certificate. `PUBLIC_URL` must be `http://` here: an `https://` value turns on Secure cookies, browsers will not send them over http and login would fail.
   - Public site: `DOMAIN=your.domain` and `PUBLIC_URL=https://your.domain`, with router ports 80 and 443 forwarded to the server. Caddy obtains the certificate itself.
3. **`.env` was not really edited.** Check: `grep -n DOMAIN .env`.
4. **The containers were not recreated.** Changing `.env` has no effect until: `docker compose up -d --force-recreate`.
5. **A shell variable overrides `.env`.** Variables already set in your shell win for Compose. Check with `echo "[$DOMAIN]"` and `unset DOMAIN` if needed.
6. **A 502 right after starting is normal.** The app needs about 10 seconds; Caddy starts when it is healthy. Look at `docker compose ps` for `(healthy)`.
7. **The browser cached the old redirect.** After Caddy once answered `308` to https, the browser keeps doing it. Use a private window, or forget the site in the browser history, and make sure "HTTPS-Only Mode" is off for a plain-http LAN site.

Working sequence for a LAN:

```bash
sed -i 's/^DOMAIN=.*/DOMAIN=:80/' .env
sed -i 's|^PUBLIC_URL=.*|PUBLIC_URL=http://<server-ip>|' .env
docker compose config | grep -n DOMAIN         # what Compose will really pass
docker compose up -d --force-recreate
sleep 10
docker compose ps                              # app (healthy)
docker compose exec caddy printenv DOMAIN      # :80
curl -sI http://<server-ip> | head -3          # HTTP/1.1 200 OK
```

## Diagnostics

```bash
ip -4 addr | grep inet                 # is <server-ip> really this machine?
ss -tlnp | grep -e ':3000' -e ':80 '   # what listens, and on which address
docker compose config | grep -n DOMAIN # what Compose passes
docker compose ps
docker compose logs app --tail 40      # production mode exits on bad settings (secret, mail)
curl -sI http://<server-ip> | head -3
```

- Without Docker (`npm start`) the server reads `.env` but never overrides variables that are already set; it listens on `HOST` (`.env.example` uses `127.0.0.1`, loopback only, meant for a reverse proxy).
- `npm run dev`: port 3000 serves only the API; the UI is Vite on 5173, reachable from other machines only with `vite --host`.
- Publishing port 3000 directly (`ports: - "3000:3000"` under `app`) bypasses Caddy. Compose sets `TRUST_PROXY=true`, so direct clients could spoof `X-Forwarded-For` and dodge rate limits: use it only for tests on a trusted LAN.
- `TRUST_PROXY=true` in `.env` is fine under Compose (forced anyway, Caddy is in front); set `false` for `npm start` with no proxy.

## Email does not arrive

- `docker compose logs app` shows send errors; sending never blocks bookings, it is only logged.
- `MAIL_FROM` must contain an address: `MAIL_FROM="YOTA Serbia <your-sending-mailbox@gmail.com>"`. With only a display name the mail server rejects the message; the app then falls back to `SMTP_USER` and logs a warning at startup.
- Gmail needs an app password (see the README, "Email setup"), not the account password.
- **Every login sends a security code.** A normal Gmail mailbox sends roughly 500 messages per day, so login codes are capped (`LOGIN_MAIL_DAILY_LIMIT`, default 250 per day) to leave room for sign-up and reset mails. When the cap is reached users see "try again later".
- Check the spam folder; codes and links are single use and expire.

## Rotating secrets

Rotate anything that was pasted into a chat, a screenshot or an issue:

- `SESSION_SECRET`: `openssl rand -hex 48`, put it in `.env`, then `docker compose up -d --force-recreate`. Everyone is signed out.
- The Google app password: revoke it at <https://myaccount.google.com/apppasswords>, create a new one, update `SMTP_PASS`, recreate the containers.
- Never commit `.env` or paste it anywhere.

## The code is asked on every login

The remembered-browser cookie `yota_td` is only set after a successful code entry and is dropped by private windows, cleared cookies, a password change or reset, a ban or "Sign out of all devices". The admin account is always asked. If a reverse proxy strips cookies or PUBLIC_URL is https while the site is opened over http, the Secure cookie is never stored.
