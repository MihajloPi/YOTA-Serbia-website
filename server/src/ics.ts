import type { Block } from './bookingRules';

function esc(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Fold a content line to 75 octets, per RFC 5545. */
function fold(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let i = 0;
  let limit = 75;
  while (i < bytes.length) {
    let end = Math.min(i + limit, bytes.length);
    // do not split a multi-byte UTF-8 sequence
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
    parts.push(bytes.subarray(i, end).toString('utf8'));
    i = end;
    limit = 74;
  }
  return parts.join('\r\n ');
}

function stamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export function buildIcs(station: string, year: number, blocks: Block[], nowMs: number): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//YOTA Serbia Scheduler//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(`${station} operating schedule ${year}`)}`,
    'X-WR-TIMEZONE:UTC',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ];
  for (const b of blocks) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${station}-${b.userCallsign}-${b.bands.join('+')}-${b.modes.join('+')}-${stamp(b.startMs)}@yota-serbia`,
      `DTSTAMP:${stamp(nowMs)}`,
      `DTSTART:${stamp(b.startMs)}`,
      `DTEND:${stamp(b.endMs)}`,
      `SUMMARY:${esc(`${station}: ${b.userCallsign} ${b.bands.join('+')} ${b.modes.join('+')}`)}`,
      `DESCRIPTION:${esc(`Operator ${b.userCallsign} on ${station}, ${b.bands.join(', ')} ${b.modes.join(', ')}. Times are UTC.${b.note ? ` Note: ${b.note}` : ''}`)}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
