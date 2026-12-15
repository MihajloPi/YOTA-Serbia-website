import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import * as schema from './schema';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/** The Drizzle handle over ONE better-sqlite3 connection (synchronous). The raw driver is `db.$client`. */
export type DB = BetterSQLite3Database<typeof schema> & { $client: Database.Database };
/** What query helpers accept: the DB itself or the `tx` inside `db.transaction((tx) => ...)`. */
export type Q = BaseSQLiteDatabase<'sync', Database.RunResult, typeof schema>;

export const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    callsign TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    email TEXT,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
    created_at TEXT NOT NULL
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_year INTEGER NOT NULL,
    station_callsign TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    band TEXT NOT NULL,
    mode TEXT NOT NULL,
    slot_start_utc TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_bookings_station ON bookings(event_year, station_callsign, slot_start_utc);
  CREATE INDEX idx_bookings_user ON bookings(user_id, slot_start_utc);
  -- Backstops for the rules enforced in bookingRules.ts
  CREATE UNIQUE INDEX uq_bookings_resource ON bookings(event_year, station_callsign, band, mode, slot_start_utc);
  CREATE UNIQUE INDEX uq_bookings_user_slot ON bookings(event_year, user_id, slot_start_utc);
  `,
`
  -- v2: required + verified email, language, one-time codes. Every pre-existing user is "legacy":
  -- they may still log in, but must add + verify an email before booking.
  ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN legacy INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN lang TEXT NOT NULL DEFAULT 'sr-Latn';
  UPDATE users SET legacy = 1;
  UPDATE users SET email = lower(trim(email)) WHERE email IS NOT NULL;
  UPDATE users SET email = NULL WHERE email = '';
  UPDATE users SET email = NULL WHERE email IS NOT NULL AND id NOT IN (SELECT MIN(id) FROM users WHERE email IS NOT NULL GROUP BY email);
  CREATE UNIQUE INDEX uq_users_email ON users(email) WHERE email IS NOT NULL;
  CREATE TABLE email_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('verify','reset')),
    code_hash TEXT NOT NULL,
    email TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_email_codes_user ON email_codes(user_id, purpose);
  CREATE INDEX idx_email_codes_hash ON email_codes(code_hash);
  `,
  `
  -- v3: the only admin is the reserved "admin" account; notes on bookings; QSL gallery; submitted radio logs.
  UPDATE users SET role = 'user' WHERE lower(callsign) <> 'admin';
  ALTER TABLE bookings ADD COLUMN note TEXT NOT NULL DEFAULT '';
  CREATE TABLE gallery (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file TEXT NOT NULL UNIQUE,
    thumb TEXT NOT NULL UNIQUE,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    sender TEXT NOT NULL DEFAULT '',
    card_date TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    station_callsign TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    filename TEXT NOT NULL,
    file TEXT NOT NULL UNIQUE,
    size INTEGER NOT NULL,
    qso_count INTEGER NOT NULL DEFAULT 0,
    forwarded INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_logs_user ON logs(user_id);
  `,
  `
  -- v4: ADIF log reminders, strikes and booking ban.
  ALTER TABLE users ADD COLUMN banned INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE operating_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    event_year INTEGER NOT NULL,
    station_callsign TEXT NOT NULL,
    start_ms INTEGER NOT NULL,
    end_ms INTEGER NOT NULL,
    deadline_ms INTEGER NOT NULL,
    stage INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','satisfied','struck')),
    cleared INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_opsessions_user ON operating_sessions(user_id, end_ms);
  -- proof that a log arrived; survives the admin deleting the file after forwarding it
  CREATE TABLE log_receipts (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    station_callsign TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  INSERT INTO log_receipts SELECT user_id, station_callsign, created_at FROM logs;
  `,
  `
  -- v5: operator names (private: only the user and the admin see them); "your session starts in 1 hour" reminders.
  ALTER TABLE users ADD COLUMN first_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE users ADD COLUMN last_name TEXT NOT NULL DEFAULT '';
  ALTER TABLE bookings ADD COLUMN by_admin INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE start_reminders (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    station_callsign TEXT NOT NULL,
    start_ms INTEGER NOT NULL,
    PRIMARY KEY (user_id, station_callsign, start_ms)
  );
  `,
  `
  -- v6: one operator may hold several modes in the same slot on the same station and band. The old unique
  -- (year,user,slot) index is dropped (data is untouched); bookingRules.findConflict enforces the rule instead.
  -- uq_bookings_resource (year,station,band,mode,slot) stays as the hard backstop.
  DROP INDEX IF EXISTS uq_bookings_user_slot;
  CREATE INDEX IF NOT EXISTS idx_bookings_user_year_slot ON bookings(event_year, user_id, slot_start_utc);
  `,
  `
  -- v7: e-mailed security code on every login. A challenge is created after a correct password; the session is
  -- only issued once its code has been entered. Token and binder are stored hashed.
  CREATE TABLE login_challenges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    binder_hash TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    email TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    code_sent_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_login_challenges_user ON login_challenges(user_id);
  `,
  `
  -- v8: a browser that completed the e-mailed code once is remembered (httpOnly cookie, only a hash is stored)
  CREATE TABLE trusted_devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    label TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX idx_trusted_devices_user ON trusted_devices(user_id);
  `,
];

export function openDb(path: string): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const raw = new Database(path);
  if (path !== ':memory:') raw.pragma('journal_mode = WAL');
  raw.pragma('foreign_keys = ON');
  // Schema changes are ONLY these hand-written migrations (see schema.ts: it merely describes the result).
  const current = raw.pragma('user_version', { simple: true }) as number;
  for (let i = current; i < MIGRATIONS.length; i++) {
    raw.transaction(() => {
      raw.exec(MIGRATIONS[i]);
      raw.pragma(`user_version = ${i + 1}`);
    })();
  }
  return drizzle(raw, { schema });
}
