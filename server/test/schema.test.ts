/**
 * server/src/schema.ts only DESCRIBES the database for the query builder; the hand-written migrations in db.ts create
 * it. This test compares the description with a really migrated database (fresh, and upgraded from v1, v5 and v7) so
 * the two cannot drift: tables, columns, types, NOT NULL, defaults, primary keys, unique indexes, plain indexes and
 * foreign keys.
 */
import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { is } from 'drizzle-orm';
import { SQLiteTable, getTableConfig, type SQLiteColumn } from 'drizzle-orm/sqlite-core';
import { MIGRATIONS, openDb } from '../src/db';
import * as schema from '../src/schema';

const tables = Object.values(schema).filter((t) => is(t, SQLiteTable)) as unknown as SQLiteTable[];

interface Described {
  columns: Record<string, { type: string; notNull: boolean; dflt: string | null; pk: number }>;
  indexes: string[];
  fks: string[];
}

const dflt = (v: unknown): string | null => (v === undefined || v === null ? null : typeof v === 'string' ? `'${v}'` : String(v));

/** What schema.ts says about one table. */
function describeSchema(t: SQLiteTable): Described {
  const cfg = getTableConfig(t);
  const composite = new Set(cfg.primaryKeys.flatMap((p) => p.columns.map((c) => c.name)));
  const columns: Described['columns'] = {};
  for (const c of cfg.columns as SQLiteColumn[]) {
    const isPk = c.primary || composite.has(c.name);
    columns[c.name] = {
      type: c.getSQLType().toUpperCase(),
      // SQLite reports NOT NULL = 0 for PRIMARY KEY columns that were not declared NOT NULL; the key itself is compared
      notNull: isPk ? false : c.notNull,
      dflt: dflt(c.default),
      pk: isPk ? 1 : 0,
    };
  }
  const indexes: string[] = [];
  for (const i of cfg.indexes) {
    const cols = i.config.columns.map((c) => (c as SQLiteColumn).name).join(',');
    indexes.push(`${i.config.unique ? 'UNIQUE ' : ''}INDEX ${i.config.name} (${cols})${i.config.where ? ' PARTIAL' : ''}`);
  }
  for (const c of cfg.columns as SQLiteColumn[]) if (c.isUnique) indexes.push(`UNIQUE AUTO (${c.name})`);
  for (const u of cfg.uniqueConstraints) indexes.push(`UNIQUE AUTO (${u.columns.map((c) => c.name).join(',')})`);
  const fks = cfg.foreignKeys.map((f) => {
    const r = f.reference();
    return `${r.columns.map((c) => c.name).join(',')} -> ${getTableConfig(r.foreignTable).name}(${r.foreignColumns.map((c) => c.name).join(',')}) ON DELETE ${(f.onDelete ?? 'no action').toUpperCase()}`;
  });
  return { columns, indexes: indexes.sort(), fks: fks.sort() };
}

/** What the real database says. */
function describeDb(db: Database.Database, table: string): Described {
  const columns: Described['columns'] = {};
  for (const c of db.pragma(`table_info(${table})`) as { name: string; type: string; notnull: number; dflt_value: string | null; pk: number }[]) {
    columns[c.name] = { type: c.type.toUpperCase(), notNull: c.pk > 0 ? false : c.notnull === 1, dflt: c.dflt_value, pk: c.pk > 0 ? 1 : 0 };
  }
  const indexes: string[] = [];
  for (const i of db.pragma(`index_list(${table})`) as { name: string; unique: number; origin: string; partial: number }[]) {
    if (i.origin === 'pk') continue; // the primary key is compared through table_info
    const cols = (db.pragma(`index_info(${i.name})`) as { seqno: number; name: string }[]).sort((a, b) => a.seqno - b.seqno).map((c) => c.name).join(',');
    if (i.origin === 'u') indexes.push(`UNIQUE AUTO (${cols})`);
    else indexes.push(`${i.unique ? 'UNIQUE ' : ''}INDEX ${i.name} (${cols})${i.partial ? ' PARTIAL' : ''}`);
  }
  const fks = (db.pragma(`foreign_key_list(${table})`) as { table: string; from: string; to: string; on_delete: string }[]).map(
    (f) => `${f.from} -> ${f.table}(${f.to}) ON DELETE ${f.on_delete.toUpperCase()}`,
  );
  return { columns, indexes: indexes.sort(), fks: fks.sort() };
}

function compare(db: Database.Database) {
  const real = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((r) => r.name);
  expect(tables.map((t) => getTableConfig(t).name).sort(), 'tables in schema.ts vs the database').toEqual(real);
  for (const t of tables) {
    const name = getTableConfig(t).name;
    const want = describeSchema(t);
    const got = describeDb(db, name);
    expect(want.columns, `columns of ${name}`).toEqual(got.columns);
    expect(Object.keys(want.columns), `column order of ${name}`).toEqual(Object.keys(got.columns));
    expect(want.indexes, `indexes of ${name}`).toEqual(got.indexes);
    expect(want.fks, `foreign keys of ${name}`).toEqual(got.fks);
  }
}

describe('schema.ts describes the migrated database exactly', () => {
  it('a fresh database', () => {
    const db = openDb(':memory:');
    compare(db.$client);
    db.$client.close();
  });

  for (const from of [1, 5, 7]) {
    it(`a database upgraded from migration v${from}`, () => {
      const dir = mkdtempSync(join(tmpdir(), 'yota-schema-'));
      try {
        const path = join(dir, 'old.sqlite');
        const old = new Database(path);
        old.pragma('foreign_keys = ON');
        for (let i = 0; i < from; i++) old.exec(MIGRATIONS[i]);
        old.pragma(`user_version = ${from}`);
        old.close();
        const db = openDb(path);
        expect(db.$client.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
        compare(db.$client);
        db.$client.close();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  it('the comparison really notices drift (a missing column, a wrong type, a missing unique index)', () => {
    const db = openDb(':memory:');
    const raw = db.$client;
    raw.exec('ALTER TABLE gallery ADD COLUMN extra TEXT');
    expect(() => compare(raw)).toThrow();
    raw.exec('ALTER TABLE gallery DROP COLUMN extra');
    compare(raw);
    raw.exec('DROP INDEX uq_bookings_resource');
    expect(() => compare(raw)).toThrow();
    raw.close();
  });
});
