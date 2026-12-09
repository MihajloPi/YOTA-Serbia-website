import { readFileSync } from 'node:fs';

export interface EventConfig {
  year: number;
  callsigns: string[];
  bands: string[];
  modes: string[];
  startUtc: string;
  endUtc: string;
}

export function validateConfig(raw: unknown): EventConfig {
  const c = raw as Partial<EventConfig>;
  const strs = (a: unknown) => Array.isArray(a) && a.length > 0 && a.every((x) => typeof x === 'string' && x.length > 0);
  if (!c || typeof c.year !== 'number') throw new Error('config: year must be a number');
  if (!strs(c.callsigns)) throw new Error('config: callsigns must be a non-empty string array');
  if (!strs(c.bands)) throw new Error('config: bands must be a non-empty string array');
  if (!strs(c.modes)) throw new Error('config: modes must be a non-empty string array');
  if (Number.isNaN(Date.parse(String(c.startUtc))) || Number.isNaN(Date.parse(String(c.endUtc)))) {
    throw new Error('config: startUtc/endUtc must be ISO-8601 UTC timestamps');
  }
  if (Date.parse(c.startUtc!) >= Date.parse(c.endUtc!)) throw new Error('config: startUtc must be before endUtc');
  return {
    year: c.year,
    callsigns: c.callsigns!.map((s) => s.toUpperCase()),
    bands: c.bands!,
    modes: c.modes!,
    startUtc: c.startUtc!,
    endUtc: c.endUtc!,
  };
}

export function loadConfig(path: string): EventConfig {
  return validateConfig(JSON.parse(readFileSync(path, 'utf8')));
}
