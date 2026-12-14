# Development

Node.js 20.19 or newer.

```bash
npm ci
npm run dev                       # API on :3000, Vite on :5173; never sends real mail
npm run typecheck
npm test                          # unit and API tests (Vitest)
npx playwright install chromium   # once
npm run test:e2e                  # end-to-end tests on :3200
npm run build && npm start        # production-like, http://localhost:3000
```

`npm start` loads `.env` and **sends real email** if SMTP is filled in. Tests and `npm run dev` force the console/in-memory transport.

## Reading codes while testing

With `MAIL_DEV=true` and `NODE_ENV` not `production`, `GET /api/dev/outbox?to=<email>&kind=verify|login|reset|booking|start-reminder|reminder|strike|ban|ban-admin|log` returns captured mail with the code in `secret` (`kind=login` for login security codes). Never expose such a server publicly.

`RATE_LIMIT_RELAX=<n>` raises per-IP limits for tests and is ignored in production.

The `--mode-*` tokens are image patterns (CSS `url()/gradient` values), not colors. The built-in `theme-init.js` fallback (`web/theme-init-fallback.ts`) defines `window.yotaTheme`, so the Light/Dark/System select works with a replacement theme that has no `theme-init.js`.

## Translations

Dictionaries are in `web/src/i18n/`: `en.ts` (key source), `sr-latn.ts`, `hu.ts`. A test checks that keys and placeholders match. Email texts are in `server/src/emails.ts`; every email must be built with `compose()` so it gets the automatic-message footer.

The first visit is always in Serbian. Hungarian still needs a native-speaker proofread.

## Themes

Everything visual is in `web/src/theme/`. The database and API do not depend on it.

A replacement theme needs:

- `index.ts` that imports `theme.css`
- `theme-init.js` (optional: sets light or dark before the page paints; if a replacement theme leaves it out, the build serves a small built-in default that follows the device)
- the CSS custom properties used by `web/src/styles/app.css`, for dark (`:root`) and light (`:root[data-theme='light']`); `--gradient-accent` may be `none` (the headline then falls back to the normal text colour)
- support for `prefers-reduced-motion`

Decorative components (`Snow`, `ThemeBackdrop`, `HeroScene` and others) are optional; the app tolerates missing ones through `web/src/lib/themeSlots.tsx`.

Artwork is original, with no manufacturer logos. Record any added third-party asset and its license in `web/src/theme/CREDITS.md`.
