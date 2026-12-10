import { describe, expect, it } from 'vitest';
import { checkPassword, normalizeCallsign, normalizeEmail, newCode } from '../src/auth';

const P = ['YT', 'YU'];

describe('callsign prefix restriction (YT/YU only)', () => {
  it('accepts Serbian callsigns, normalising case and outer whitespace', () => {
    for (const [i, o] of [['YU1ABC', 'YU1ABC'], ['yt1abc', 'YT1ABC'], [' YT1ABC ', 'YT1ABC'], ['YT1ABC\n', 'YT1ABC'], ['yu7xy', 'YU7XY'], ['YT9ABCD', 'YT9ABCD'], ['YU0A', 'YU0A']])
      expect(normalizeCallsign(i, P)).toBe(o);
  });
  it('rejects foreign and malformed callsigns', () => {
    const bad = [
      'DL1ABC', 'W1AW', '9A1A', '9A1AA', 'S51ABC', 'YO3ABC', 'YB1ABC', 'YL2ABC', 'YS1A', 'YV1ABC', 'ZZ1ABC', 'K1ABC', 'G4ABC', 'OE1ABC', 'HA1ABC',
      'YT', 'YT1', 'YU', 'YT1A2', 'YT12ABC', 'YTABC', 'YT26YOTA', 'YU26YOTA', 'YT1ABCDE', 'YT1ABC/P', 'YT1ABC/M', '/YT1ABC', 'YT 1ABC', 'Y T1ABC',
      'YT1AB-C', 'YT1ABC;', "YT1ABC'--", '<b>YT1ABC</b>', '', '   ', 'YT1ABC\nDL1ABC', 'YT1ABC\u0000',
    ];
    for (const c of bad) expect(normalizeCallsign(c, P), JSON.stringify(c)).toBeNull();
    for (const c of [null, undefined, 5, {}, [], ['YT1ABC']]) expect(normalizeCallsign(c, P)).toBeNull();
  });
  it('rejects unicode lookalikes and case-mapping tricks', () => {
    expect(normalizeCallsign('УТ1АВС', P)).toBeNull(); // Cyrillic UT1ABC
    expect(normalizeCallsign('YT1АBC', P)).toBeNull(); // Cyrillic A in the suffix
    expect(normalizeCallsign('ΥT1ABC', P)).toBeNull(); // Greek capital upsilon
    expect(normalizeCallsign('YT1ıBC', P)).toBeNull(); // dotless i upper-cases to ASCII I
    expect(normalizeCallsign('ＹＴ１ＡＢＣ', P)).toBeNull(); // fullwidth
    expect(normalizeCallsign('YT1​ABC', P)).toBeNull(); // zero width space
    expect(normalizeCallsign('YT1ABC‮', P)).toBeNull(); // RTL override
  });
  it('prefixes come from config', () => {
    expect(normalizeCallsign('DL1ABC', ['DL'])).toBe('DL1ABC');
    expect(normalizeCallsign('YT1ABC', ['DL'])).toBeNull();
  });
});

describe('email', () => {
  it('normalises and validates', () => {
    expect(normalizeEmail('  Ana.K@Example.ORG ')).toBe('ana.k@example.org');
    for (const e of ['', 'a', 'a@b', 'a@@b.co', 'a b@c.de', 'a@b..co', 'a@-b.co', 'a@b.co\n,c@d.co', 'a@b.co>', '"a"@b.co', 'ä@b.co', 'a@b.co\r\nBcc: x@y.z', null, 7])
      expect(normalizeEmail(e), JSON.stringify(e)).toBeNull();
  });
});

describe('password policy', () => {
  it('accepts reasonable passwords', () => {
    expect(checkPassword('correct-horse-9')).toBeNull();
    expect(checkPassword('  spaced out pass ')).toBeNull();
  });
  it('rejects short, whitespace, padded-short, common and weak', () => {
    expect(checkPassword('short')).toBe('password_too_short');
    expect(checkPassword('        ')).toBe('password_whitespace');
    expect(checkPassword('')).toBe('password_whitespace');
    expect(checkPassword('  abc   ')).toBe('password_too_short');
    expect(checkPassword('password')).toBe('password_common');
    expect(checkPassword('Password123')).toBe('password_common');
    expect(checkPassword('12345678')).toBe('password_common');
    expect(checkPassword('aaaaaaaaaa')).toBe('password_weak');
    expect(checkPassword('yu1abc1abc'.slice(0, 6), { callsign: 'YU1ABC' })).not.toBeNull();
    expect(checkPassword(12345678)).toBe('invalid_password');
    expect(checkPassword('x'.repeat(201))).toBe('invalid_password');
  });
});

describe('codes', () => {
  it('are 6 digits, zero padded', () => {
    for (let i = 0; i < 200; i++) expect(newCode()).toMatch(/^\d{6}$/);
  });
});
