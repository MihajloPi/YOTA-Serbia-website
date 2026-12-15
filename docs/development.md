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

## Database layer (Drizzle ORM)

Queries use Drizzle ORM on top of the synchronous better-sqlite3 driver (one connection; transactions are `db.transaction((tx) => ...)`, still synchronous and atomic). `server/src/schema.ts` only **describes** the existing tables for typing. It never creates or changes anything, and drizzle-kit is not used.

- Migrations stay hand-written: the `MIGRATIONS` array in `server/src/db.ts`, applied in order and recorded with `PRAGMA user_version`. They must be non-destructive.
- To add a table or column: (1) append a new SQL string to `MIGRATIONS`, (2) add the same table or column to `schema.ts`, (3) run `npm test`. `server/test/schema.test.ts` compares the schema with a migrated database (columns, types, NOT NULL, defaults, keys, indexes, foreign keys; fresh and upgraded from v1, v5 and v7) and fails on any drift.
- Never build SQL from variables. Use the query builder, or the `sql` tag with `${value}` (a bound parameter). `server/test/sqlLint.test.ts` fails on string-built SQL and on `sql.raw`. The only raw statements are the migrations and one fixed prepared INSERT in `routes/bookings.ts` (the 10752-row booking loop).
- `server/test/sqli.test.ts` sends injection payloads into every input and checks that nothing breaks or leaks.
