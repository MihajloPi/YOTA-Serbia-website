/**
 * Lint-style guard: SQL must never be assembled from variables.
 *
 * Every query goes through Drizzle (values are always bound parameters) or, in the few allowed places, through a
 * FIXED string literal given to better-sqlite3 `prepare`. This test parses every file under server/src with the
 * TypeScript compiler and fails on:
 *   1. `.prepare(` / `.exec(` / `.pragma(` on a database whose argument is not a plain string literal,
 *   2. any `sql.raw(...)`,
 *   3. a template literal with `${}` or a `+` concatenation whose fixed text looks like SQL (SELECT ... FROM, INSERT INTO,
 *      UPDATE ... SET, DELETE FROM, DROP/ALTER/CREATE TABLE, PRAGMA, UNION SELECT, WHERE ...),
 *   4. raw SQL entry points outside the allowlist below (a fixed literal is only fine where it is listed).
 * `sql\`...\`` tagged templates are allowed: Drizzle turns every `${value}` into a bound parameter and every `${column}`
 * into a quoted identifier.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

/** The ONLY places where SQL text is not built by the query builder. */
const ALLOWED = [
  // migrations are fixed strings; the version number comes from the loop counter
  { file: 'db.ts', call: 'pragma', text: 'user_version = ${i + 1}' },
  // the fixed migration strings of db.ts (an array constant, never user input)
  { file: 'db.ts', call: 'exec', text: 'MIGRATIONS[i]' },
  // the hot loop of a 10752-row booking: one fixed prepared INSERT, values only as bound parameters
  { file: 'routes/bookings.ts', call: 'prepare', text: 'INSERT INTO bookings(' },
];
/** Calls with a fixed literal that are fine anywhere in db.ts (pragma names, migrations). */
const FIXED_LITERAL_OK_IN = ['db.ts'];

const SQL_WORDS =
  /\b(select\s[\s\S]*\sfrom\b|insert\s+(or\s+\w+\s+)?into\b|update\s+\S+\s+set\b|delete\s+from\b|drop\s+(table|index)\b|alter\s+table\b|create\s+(unique\s+)?(table|index)\b|pragma\b|union\s+(all\s+)?select\b|\bwhere\s+[\w."]+\s*(=|<|>|!=|in\b|like\b|is\b))/i;

export function findViolations(fileName: string, source: string): string[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const at = (n: ts.Node) => `${fileName}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
  const fixedText = (n: ts.Node): string => {
    if (ts.isStringLiteralLike(n)) return n.text;
    if (ts.isTemplateExpression(n)) return n.head.text + n.templateSpans.map((s) => '${' + s.expression.getText(sf) + '}' + s.literal.text).join('');
    return n.getText(sf);
  };
  const walk = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const method = n.expression.name.text;
      const recv = n.expression.expression;
      const recvText = recv.getText(sf);
      const arg = n.arguments[0];
      // sql.raw(...) is never allowed: it is the one Drizzle door to unescaped text
      if (method === 'raw' && recvText === 'sql') out.push(`${at(n)}: sql.raw is not allowed`);
      const isDbReceiver = !ts.isRegularExpressionLiteral(recv) && /(^|\.)(\$client|client|raw|db|ctx\.db|old|probe)$/.test(recvText);
      if ((method === 'prepare' || method === 'exec' || method === 'pragma') && (method === 'prepare' || isDbReceiver) && arg) {
        const text = fixedText(arg);
        const literal = ts.isStringLiteralLike(arg);
        const allowed = ALLOWED.some((a) => a.call === method && fileName.endsWith(a.file) && text.includes(a.text));
        if (!literal && !allowed) out.push(`${at(n)}: .${method}() with a non-literal argument: ${text.slice(0, 60)}`);
        else if (!allowed && !FIXED_LITERAL_OK_IN.some((f) => fileName.endsWith(f))) out.push(`${at(n)}: raw .${method}() outside the allowlist: ${text.slice(0, 60)}`);
      }
    }
    // SQL text assembled with ${} or +
    if (ts.isTemplateExpression(n) && !(ts.isTaggedTemplateExpression(n.parent) && n.parent.tag.getText(sf) === 'sql')) {
      const fixed = n.head.text + n.templateSpans.map((s) => s.literal.text).join(' ');
      if (SQL_WORDS.test(fixed) && !ALLOWED.some((a) => fileName.endsWith(a.file) && fixedText(n).includes(a.text)))
        out.push(`${at(n)}: template literal builds SQL from variables: ${fixed.trim().slice(0, 60)}`);
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const parts = [n.left, n.right].filter((p) => ts.isStringLiteralLike(p)) as ts.StringLiteralLike[];
      const dynamic = [n.left, n.right].some((p) => !ts.isStringLiteralLike(p));
      if (dynamic && parts.some((p) => SQL_WORDS.test(p.text))) out.push(`${at(n)}: string concatenation builds SQL: ${parts[0].text.slice(0, 60)}`);
    }
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return out;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? sourceFiles(p) : p.endsWith('.ts') ? [p] : [];
  });
}

describe('no SQL is built from variables', () => {
  const root = join(process.cwd(), 'server', 'src');
  it('every file under server/src is clean', () => {
    const files = sourceFiles(root);
    expect(files.length).toBeGreaterThan(10);
    const bad = files.flatMap((f) => findViolations(relative(root, f).replace(/\\/g, '/'), readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });

  it('raw SQL entry points exist only where allowed (db.ts and one fixed INSERT)', () => {
    const files = sourceFiles(root);
    const hits: string[] = [];
    for (const f of files) {
      const rel = relative(root, f).replace(/\\/g, '/');
      const sf = ts.createSourceFile(rel, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true);
      const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'prepare') hits.push(rel);
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    expect(hits).toEqual(['routes/bookings.ts']);
  });

  // the checker itself: it must catch the classic mistakes
  describe('the checker catches injection-prone code', () => {
    const bad: [string, string][] = [
      ['template with a variable', 'const q = (n: string) => db.$client.prepare(`SELECT * FROM users WHERE callsign = \'${n}\'`).get();'],
      ['template in a variable', 'const sqlText = `DELETE FROM bookings WHERE id IN (${ids.join(",")})`; db.$client.prepare(sqlText);'],
      ['concatenation', 'db.$client.prepare("SELECT * FROM users WHERE id = " + id).get();'],
      ['concatenation in a variable', 'const q = "UPDATE users SET banned = 1 WHERE callsign = \'" + name + "\'";'],
      ['non-literal prepare', 'db.$client.prepare(query).all();'],
      ['sql.raw', 'const x = sql.raw(userInput);'],
      ['exec with a template', 'db.$client.exec(`DROP TABLE ${t}`);'],
      ['pragma with a template', 'db.$client.pragma(`table_info(${t})`);'],
      ['a fixed literal prepare outside the allowlist', 'db.$client.prepare("SELECT 1").get();'],
    ];
    for (const [name, code] of bad) it(`flags: ${name}`, () => expect(findViolations('routes/x.ts', code).length).toBeGreaterThan(0));

    const good: [string, string][] = [
      ['drizzle builder', 'db.select().from(users).where(eq(users.callsign, name)).get();'],
      ['sql tag with a bound value and a column', 'const a = sql<number>`count(${users.id}) + ${n}`;'],
      ['ordinary text with a template', 'const m = `Select the ${band} band where you operate`;'],
      ['regex exec', 'const m = /^(.*)\\.(\\w+)$/.exec(base);'],
    ];
    for (const [name, code] of good) it(`accepts: ${name}`, () => expect(findViolations('routes/x.ts', code)).toEqual([]));
  });
});
