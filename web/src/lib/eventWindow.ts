import type { EventConfig } from './api';
import { fmtDateTime } from './time';

/**
 * The configured window as text. The end is shown as the exclusive end ("... until Fri 1 Jan 00:00 UTC"), never as
 * 23:59, wherever the window is described.
 */
export function eventBounds(config: EventConfig): { from: string; to: string } {
  const text = (ms: number) => `${fmtDateTime(ms, 'UTC')} UTC`;
  let end = Date.parse(config.endUtc);
  if (end % 60000 === 59000) end += 1000; // 23:59:59 means "through the end of that minute/day"
  return { from: text(Date.parse(config.startUtc)), to: text(end) };
}
