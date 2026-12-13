import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { en } from './en';
import { srLatn } from './sr-latn';
import { hu } from './hu';
import { detectLang, interpolate } from './index';

const keys = (o: object) => Object.keys(o).sort();
const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('dictionaries', () => {
  it('have exactly the same keys', () => {
    expect(keys(srLatn)).toEqual(keys(en));
    expect(keys(hu)).toEqual(keys(en));
  });
  it('have no empty values and use the same {placeholders} in all languages', () => {
    for (const dict of [srLatn, hu]) {
      for (const k of keys(en)) {
        const a = (en as Record<string, string>)[k], b = (dict as Record<string, string>)[k];
        expect(a.length, k).toBeGreaterThan(0);
        expect(b.length, k).toBeGreaterThan(0);
        expect(params(b), `placeholders of ${k}`).toEqual(params(a));
      }
    }
  });
  it('Hungarian has its own letters and no untranslated English', () => {
    const all = Object.values(hu).join(' ');
    for (const ch of ['á', 'é', 'í', 'ó', 'ö', 'ő', 'ú', 'ü', 'ű']) expect(all).toContain(ch);
    expect(keys(en).filter((k) => (en as Record<string, string>)[k] === (hu as Record<string, string>)[k] && (en as Record<string, string>)[k].length > 12)).toEqual([]);
  });
  it('Serbian addresses the reader informally, says "imejl", and nobody is told to operate without a licence', () => {
    const sr = Object.values(srLatn).join(' \n ');
    expect(sr).not.toMatch(/(^|[^\p{L}])(Vi|vi|Vaš\p{L}*|vaš\p{L}*|Izaberite|Unesite|Pokušajte|Prijavite|Možete|Označite|Dodajte)(?!\p{L})/u);
    expect(sr).not.toMatch(/(^|[^\p{L}])[Mm]ejl/u);
    for (const d of [en, srLatn, hu]) expect(Object.values(d).join(' ')).not.toMatch(/unlicensed|bez licence|engedéllyel még nem|coordinator|koordinator/i);
    expect(srLatn['auth.register']).toBe('Registruj se');
  });
  it('every plural family has an "other" form in all languages', () => {
    const bases = new Set(keys(en).filter((k) => /\.(one|few|other)$/.test(k)).map((k) => k.replace(/\.(one|few|other)$/, '')));
    expect(bases.size).toBeGreaterThan(0);
    for (const b of bases) for (const d of [en, srLatn, hu]) expect(`${b}.other` in d, b).toBe(true);
  });
  it('Serbian is Latin script with proper diacritics, not Cyrillic, and translated', () => {
    for (const [k, v] of Object.entries(srLatn)) expect(/[\u0400-\u04FF]/.test(v), k).toBe(false);
    const all = Object.values(srLatn).join(' ');
    for (const ch of ['č', 'ć', 'š', 'ž', 'đ']) expect(all).toContain(ch);
    // no key may be left as an English copy, except short names/technical values
    const same = keys(en).filter((k) => (en as Record<string, string>)[k] === (srLatn as Record<string, string>)[k] && (en as Record<string, string>)[k].length > 12 && k !== 'role.admin');
    expect(same).toEqual([]);
  });
  it('every t("key") used in the source exists', () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(f) && !/\.test\./.test(f)) files.push(p); } };
    walk(join(process.cwd(), 'web', 'src'));
    const used = new Set<string>();
    for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/\bt\('([\w.]+)'/g)) used.add(m[1]);
    for (const m of [...files].flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/\btp\('([\w.]+)'/g)])) used.add(`${m[1]}.other`);
    expect(used.size).toBeGreaterThan(100);
    for (const k of used) expect(k in en, k).toBe(true);
  });
  it('a key with {placeholders} is never used without parameters', () => {
    const bad: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f) && !/\.test\./.test(f))
          for (const m of readFileSync(p, 'utf8').matchAll(/\bt\('([\w.]+)'\)/g))
            if (params((en as Record<string, string>)[m[1]] ?? '').length) bad.push(`${f}: ${m[1]}`);
      }
    };
    walk(join(process.cwd(), 'web', 'src'));
    expect(bad).toEqual([]);
  });
  it('every server error code the client can see has a translation', () => {
    const codes = ['unauthorized', 'forbidden', 'not_found', 'bad_request', 'invalid_json', 'unsupported_media_type', 'payload_too_large', 'internal_error', 'rate_limited', 'bad_credentials',
      'invalid_callsign', 'email_required', 'invalid_email', 'email_taken', 'callsign_taken', 'invalid_password', 'password_too_short', 'password_whitespace', 'password_common', 'password_weak',
      'email_unverified', 'email_already_verified', 'invalid_code', 'code_expired', 'code_locked', 'invalid_token', 'invalid_lang', 'too_many_combinations', 'invalid_time', 'misaligned', 'out_of_window', 'in_past',
      'too_long', 'too_many_modes', 'invalid_challenge', 'login_mail_busy', 'invalid_station', 'invalid_band', 'invalid_mode', 'invalid_id', 'invalid_ids', 'conflict_slot', 'conflict_self', 'conflict_operator', 'foreign_callsign',
      'admin_disabled', 'admin_cannot_book', 'wrong_current_password', 'invalid_user', 'invalid_note', 'invalid_caption', 'unsupported_image', 'invalid_image', 'unsupported_log', 'invalid_log', 'banned', 'user_banned', 'name_required', 'invalid_name', 'cancel_locked'];
    for (const c of codes) for (const d of [en, srLatn, hu]) expect(`err.${c}` in d, c).toBe(true);
  });
});

describe('language selection', () => {
  it('Serbian on a first visit; a stored choice persists', () => {
    expect(detectLang(null)).toBe('sr-Latn');
    expect(detectLang('xx')).toBe('sr-Latn');
    expect(detectLang('en')).toBe('en');
    expect(detectLang('hu')).toBe('hu');
    expect(detectLang('sr-Latn')).toBe('sr-Latn');
  });
  it('interpolates', () => expect(interpolate('a {x} b {y}', { x: 1 })).toBe('a 1 b {y}'));
});
