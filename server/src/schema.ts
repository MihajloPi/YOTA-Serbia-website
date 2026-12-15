/**
 * Typed description of the CURRENT database schema (what MIGRATIONS in db.ts produce after the last version).
 *
 * This file is only a description for the query builder. It never creates or alters anything: the hand-written
 * migrations in db.ts (PRAGMA user_version) are the one and only way the database changes, and drizzle-kit is not
 * used. `server/test/schema.test.ts` compares this file with a real migrated database (columns, types, NOT NULL,
 * defaults, unique indexes) so the two cannot drift.
 *
 * TypeScript keys are deliberately the SQL column names (snake_case) so rows keep the shape the code always had.
 * Booleans are plain 0/1 integers, as stored.
 */
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

export const users = sqliteTable(
  'users',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    callsign: text('callsign').notNull().unique(),
    password_hash: text('password_hash').notNull(),
    email: text('email'),
    role: text('role', { enum: ['user', 'admin'] }).notNull().default('user'),
    created_at: text('created_at').notNull(),
    email_verified: integer('email_verified').notNull().default(0),
    legacy: integer('legacy').notNull().default(0),
    lang: text('lang').notNull().default('sr-Latn'),
    banned: integer('banned').notNull().default(0),
    first_name: text('first_name').notNull().default(''),
    last_name: text('last_name').notNull().default(''),
  },
  (t) => [uniqueIndex('uq_users_email').on(t.email).where(sql`${t.email} IS NOT NULL`)],
);

export const sessions = sqliteTable('sessions', {
  token_hash: text('token_hash').primaryKey(),
  user_id: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  expires_at: integer('expires_at').notNull(),
});

export const bookings = sqliteTable(
  'bookings',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    event_year: integer('event_year').notNull(),
    station_callsign: text('station_callsign').notNull(),
    user_id: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    band: text('band').notNull(),
    mode: text('mode').notNull(),
    slot_start_utc: text('slot_start_utc').notNull(),
    created_at: text('created_at').notNull(),
    note: text('note').notNull().default(''),
    by_admin: integer('by_admin').notNull().default(0),
  },
  (t) => [
    index('idx_bookings_station').on(t.event_year, t.station_callsign, t.slot_start_utc),
    index('idx_bookings_user').on(t.user_id, t.slot_start_utc),
    uniqueIndex('uq_bookings_resource').on(t.event_year, t.station_callsign, t.band, t.mode, t.slot_start_utc),
    index('idx_bookings_user_year_slot').on(t.event_year, t.user_id, t.slot_start_utc),
  ],
);

export const email_codes = sqliteTable(
  'email_codes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    user_id: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    purpose: text('purpose', { enum: ['verify', 'reset'] }).notNull(),
    code_hash: text('code_hash').notNull(),
    email: text('email').notNull(),
    expires_at: integer('expires_at').notNull(),
    attempts: integer('attempts').notNull().default(0),
    created_at: integer('created_at').notNull(),
  },
  (t) => [index('idx_email_codes_user').on(t.user_id, t.purpose), index('idx_email_codes_hash').on(t.code_hash)],
);

export const gallery = sqliteTable('gallery', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  file: text('file').notNull().unique(),
  thumb: text('thumb').notNull().unique(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  sender: text('sender').notNull().default(''),
  card_date: text('card_date').notNull().default(''),
  note: text('note').notNull().default(''),
  created_at: text('created_at').notNull(),
});

export const logs = sqliteTable(
  'logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    user_id: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    station_callsign: text('station_callsign').notNull(),
    note: text('note').notNull().default(''),
    filename: text('filename').notNull(),
    file: text('file').notNull().unique(),
    size: integer('size').notNull(),
    qso_count: integer('qso_count').notNull().default(0),
    forwarded: integer('forwarded').notNull().default(0),
    created_at: text('created_at').notNull(),
  },
  (t) => [index('idx_logs_user').on(t.user_id)],
);

export const app_meta = sqliteTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export const operating_sessions = sqliteTable(
  'operating_sessions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    user_id: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    event_year: integer('event_year').notNull(),
    station_callsign: text('station_callsign').notNull(),
    start_ms: integer('start_ms').notNull(),
    end_ms: integer('end_ms').notNull(),
    deadline_ms: integer('deadline_ms').notNull(),
    stage: integer('stage').notNull().default(0),
    status: text('status', { enum: ['open', 'satisfied', 'struck'] }).notNull().default('open'),
    cleared: integer('cleared').notNull().default(0),
  },
  (t) => [index('idx_opsessions_user').on(t.user_id, t.end_ms)],
);

export const log_receipts = sqliteTable('log_receipts', {
  user_id: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  station_callsign: text('station_callsign').notNull(),
  created_at: text('created_at').notNull(),
});

export const start_reminders = sqliteTable(
  'start_reminders',
  {
    user_id: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    station_callsign: text('station_callsign').notNull(),
    start_ms: integer('start_ms').notNull(),
  },
  (t) => [primaryKey({ columns: [t.user_id, t.station_callsign, t.start_ms] })],
);

export const login_challenges = sqliteTable(
  'login_challenges',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    user_id: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    token_hash: text('token_hash').notNull().unique(),
    binder_hash: text('binder_hash').notNull(),
    code_hash: text('code_hash').notNull(),
    email: text('email').notNull(),
    created_at: integer('created_at').notNull(),
    code_sent_at: integer('code_sent_at').notNull(),
    expires_at: integer('expires_at').notNull(),
    attempts: integer('attempts').notNull().default(0),
  },
  (t) => [index('idx_login_challenges_user').on(t.user_id)],
);

export const trusted_devices = sqliteTable(
  'trusted_devices',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    user_id: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    token_hash: text('token_hash').notNull().unique(),
    created_at: integer('created_at').notNull(),
    last_used_at: integer('last_used_at').notNull(),
    expires_at: integer('expires_at').notNull(),
    label: text('label').notNull().default(''),
  },
  (t) => [index('idx_trusted_devices_user').on(t.user_id)],
);

export type UserRow = typeof users.$inferSelect;
export type BookingRow = typeof bookings.$inferSelect;
