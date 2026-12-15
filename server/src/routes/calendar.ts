import type { FastifyInstance } from 'fastify';
import { and, asc, eq } from 'drizzle-orm';
import type { Ctx } from '../ctx';
import { bookings } from '../schema';
import { mergeBlocks } from '../bookingRules';
import { buildIcs } from '../ics';
import { selectRows, toExisting } from './bookings';

export function calendarRoutes(app: FastifyInstance, ctx: Ctx) {
  app.get('/api/calendar/:file', async (req, reply) => {
    const file = (req.params as { file: string }).file;
    const m = /^([A-Za-z0-9]+)\.ics$/.exec(file);
    const station = m?.[1].toUpperCase();
    if (!station || !ctx.cfg.callsigns.includes(station))
      return reply.code(404).send({ error: 'not_found', message: 'Unknown station.' });
    const rows = selectRows(ctx.db)
      .where(and(eq(bookings.event_year, ctx.cfg.year), eq(bookings.station_callsign, station)))
      .orderBy(asc(bookings.slot_start_utc))
      .all();
    const ics = buildIcs(station, ctx.cfg.year, mergeBlocks(rows.map(toExisting), ctx.cfg.modes, ctx.cfg.bands), ctx.now(), ctx.cfg.bandMhz, ctx.cfg.bands, ctx.cfg.modes);
    return reply
      .header('Content-Type', 'text/calendar; charset=utf-8')
      .header('Content-Disposition', `inline; filename="${station}.ics"`)
      .header('Cache-Control', 'public, max-age=60')
      .send(ics);
  });
}

