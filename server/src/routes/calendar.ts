import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../ctx';
import { mergeBlocks } from '../bookingRules';
import { buildIcs } from '../ics';
import { toExisting } from './bookings';

export function calendarRoutes(app: FastifyInstance, ctx: Ctx) {
  app.get('/api/calendar/:file', async (req, reply) => {
    const file = (req.params as { file: string }).file;
    const m = /^([A-Za-z0-9]+)\.ics$/.exec(file);
    const station = m?.[1].toUpperCase();
    if (!station || !ctx.cfg.callsigns.includes(station))
      return reply.code(404).send({ error: 'not_found', message: 'Unknown station.' });
    const rows = ctx.db
      .prepare(
        `SELECT b.id, b.station_callsign, b.user_id, u.callsign, b.band, b.mode, b.slot_start_utc, b.note
         FROM bookings b JOIN users u ON u.id = b.user_id
         WHERE b.event_year = ? AND b.station_callsign = ? ORDER BY b.slot_start_utc`,
      )
      .all(ctx.cfg.year, station) as Parameters<typeof toExisting>[0][];
    const ics = buildIcs(station, ctx.cfg.year, mergeBlocks(rows.map(toExisting), ctx.cfg.modes, ctx.cfg.bands), ctx.now(), ctx.cfg.bandMhz, ctx.cfg.bands, ctx.cfg.modes);
    return reply
      .header('Content-Type', 'text/calendar; charset=utf-8')
      .header('Content-Disposition', `inline; filename="${station}.ics"`)
      .header('Cache-Control', 'public, max-age=60')
      .send(ics);
  });
}

