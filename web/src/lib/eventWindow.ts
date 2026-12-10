import type { EventConfig } from './api';
import { fmtDateTime } from './time';

/** The configured window as text, e.g. from "Tue 1 Dec 00:00 UTC" to "Thu 31 Dec 23:59 UTC". */
export function eventBounds(config: EventConfig): { from: string; to: string } {
  const text = (iso: string) => `${fmtDateTime(Date.parse(iso), 'UTC')} UTC`;
  return { from: text(config.startUtc), to: text(config.endUtc) };
}
