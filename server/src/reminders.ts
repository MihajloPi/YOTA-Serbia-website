/**
 * Session-start reminders, ADIF log reminders, strikes and booking ban.
 *
 * A session is a user's contiguous 30-minute blocks on one station callsign (any band/mode). It is due 48 h after it
 * ends; reminders go out at +24 h, +36 h and +47 h. Three missed deadlines in a row pause booking.
 * All state lives in the database (operating_sessions), so restarts never repeat a reminder or a strike.
 * The server has to be running for reminders to be sent (index.ts calls runReminders every minute).
 */
import type { Ctx } from './ctx';
import { banAdminEmail, banEmail, logReminderEmail, startReminderEmail, strikeEmail } from './emails';
import { asLang } from './format';
import { SLOT_MS } from './bookingRules';

const HOUR = 3600_000;
export const REMIND_AT_H = [24, 36, 47];
export const DEADLINE_MS = 48 * HOUR;
/** A final reminder sent later than this after it was due gets a new deadline (grace period). */
const LATE_MS = 15 * 60_000;
export const GRACE_MS = 24 * HOUR;
export const STRIKE_LIMIT = 3;

export interface SessionRow {
  id: number;
  user_id: number;
  event_year: number;
  station_callsign: string;
  start_ms: number;
  end_ms: number;
  deadline_ms: number;
  stage: number;
  status: 'open' | 'satisfied' | 'struck';
  cleared: number;
}
interface UserRow {
  id: number;
  callsign: string;
  email: string | null;
  email_verified: number;
  legacy: number;
  lang: string;
  banned: number;
  first_name: string;
}

/** Sessions that ended before this moment (the first start with this feature) never get reminders or strikes. */
export function initReminders(ctx: Ctx) {
  ctx.db.prepare("INSERT OR IGNORE INTO app_meta(key, value) VALUES ('reminders_since', ?)").run(String(ctx.now()));
  releaseOldBans(ctx);
}

/**
 * Strikes and bans belong to the event year (config year): a new year is a fresh start. A ban is lifted automatically
 * when the user has no uncleared strike left in the CURRENT year (old rows stay in the table, nothing is deleted).
 */
export function releaseOldBans(ctx: Ctx) {
  ctx.db
    .prepare(
      "UPDATE users SET banned = 0 WHERE banned = 1 AND role <> 'admin' AND NOT EXISTS (SELECT 1 FROM operating_sessions o WHERE o.user_id = users.id AND o.event_year = ? AND o.status = 'struck' AND o.cleared = 0)",
    )
    .run(ctx.cfg.year);
}
const since = (ctx: Ctx) => Number((ctx.db.prepare("SELECT value FROM app_meta WHERE key = 'reminders_since'").get() as { value: string }).value);

/**
 * Bring operating_sessions in line with the bookings (cancellations and admin edits are picked up here).
 *
 * Sessions are matched to the stored ones by overlap (same operator and station), never by exact times, so an admin
 * editing a past session cannot add or erase a strike or cause a reminder to be sent again:
 *  - same end: nothing changes (only the start may move);
 *  - the end moves (trimmed or extended): the session keeps its stage, status and deadline (a later end can only
 *    postpone an open deadline);
 *  - a block in the middle is removed (split): the part with the original end keeps everything, the other part is
 *    recorded as a neutral row so it can never produce a second reminder or strike;
 *  - two sessions are bridged (merge): the result keeps the most advanced reminder stage; an uncleared strike of a
 *    swallowed session is kept as it was;
 *  - bookings that no longer exist at all (cancelled or deleted by the admin) are forgotten.
 * Slots are counted once however many modes they hold.
 */
export function syncSessions(ctx: Ctx, userId?: number) {
  const { db, cfg } = ctx;
  const now = ctx.now();
  const from = since(ctx);
  const only = userId === undefined ? '' : ' AND user_id = ?';
  const args = userId === undefined ? [cfg.year] : [cfg.year, userId];
  db.transaction(() => {
    const blocks = db
      .prepare(
        `SELECT DISTINCT user_id, station_callsign AS station, slot_start_utc AS slot FROM bookings
         WHERE event_year = ?${only} AND user_id IN (SELECT id FROM users WHERE role <> 'admin')
         ORDER BY user_id, station_callsign, slot_start_utc`,
      )
      .all(...args) as { user_id: number; station: string; slot: string }[];
    const merged: { userId: number; station: string; start: number; end: number }[] = [];
    for (const b of blocks) {
      const start = Date.parse(b.slot);
      const last = merged[merged.length - 1];
      if (last && last.userId === b.user_id && last.station === b.station && last.end === start) last.end = start + SLOT_MS;
      else merged.push({ userId: b.user_id, station: b.station, start, end: start + SLOT_MS });
    }
    const overlaps = (o: SessionRow, s: { userId: number; station: string; start: number; end: number }) =>
      o.user_id === s.userId && o.station_callsign === s.station && o.start_ms < s.end && o.end_ms > s.start;
    const ended = merged.filter((s) => s.end <= now && s.end > from);

    const old = db.prepare(`SELECT * FROM operating_sessions WHERE event_year = ?${only} ORDER BY end_ms, id`).all(...args) as SessionRow[];
    const claimed = new Set<number>();
    const matched = new Map<(typeof ended)[number], SessionRow>();
    // 1) the stored session with the very same end is the same session; 2) otherwise the one overlapping most
    for (const s of ended) {
      const o = old.find((x) => !claimed.has(x.id) && overlaps(x, s) && x.end_ms === s.end);
      if (o) { claimed.add(o.id); matched.set(s, o); }
    }
    for (const s of ended) {
      if (matched.has(s)) continue;
      const cand = old.filter((x) => !claimed.has(x.id) && overlaps(x, s));
      cand.sort((x, y) => Math.min(y.end_ms, s.end) - Math.max(y.start_ms, s.start) - (Math.min(x.end_ms, s.end) - Math.max(x.start_ms, s.start)));
      if (cand[0]) { claimed.add(cand[0].id); matched.set(s, cand[0]); }
    }
    // 3) an admin moved the session to the other station: same operator, same time, the old station no longer booked.
    //    The stored session (status, stage, deadline, strike) simply follows it, so nothing is re-sent or re-struck.
    for (const s of ended) {
      if (matched.has(s)) continue;
      const cand = old.filter(
        (x) => !claimed.has(x.id) && x.user_id === s.userId && x.station_callsign !== s.station && x.start_ms < s.end && x.end_ms > s.start &&
          !merged.some((m) => overlaps(x, m)),
      );
      cand.sort((x, y) => Math.min(y.end_ms, s.end) - Math.max(y.start_ms, s.start) - (Math.min(x.end_ms, s.end) - Math.max(x.start_ms, s.start)));
      if (cand[0]) { claimed.add(cand[0].id); matched.set(s, cand[0]); }
    }
    const insert = db.prepare(
      'INSERT INTO operating_sessions(user_id, event_year, station_callsign, start_ms, end_ms, deadline_ms, stage, status, cleared) VALUES (?,?,?,?,?,?,?,?,?)',
    );
    for (const s of ended) {
      const o = matched.get(s);
      const over = old.filter((x) => overlaps(x, s));
      if (o) {
        // most advanced reminder stage of everything this session swallowed; the deadline of an open one can only move later
        const stage = Math.max(o.stage, ...over.map((x) => x.stage));
        const deadline = o.status === 'open' && stage < 3 ? Math.max(o.deadline_ms, s.end + DEADLINE_MS) : o.deadline_ms;
        if (o.start_ms !== s.start || o.end_ms !== s.end || o.stage !== stage || o.deadline_ms !== deadline || o.station_callsign !== s.station)
          db.prepare('UPDATE operating_sessions SET start_ms = ?, end_ms = ?, stage = ?, deadline_ms = ?, station_callsign = ? WHERE id = ?').run(s.start, s.end, stage, deadline, s.station, o.id);
      } else if (over.length) {
        // the other half of a split: neutral (a cleared strike counts for nothing and resets nothing)
        insert.run(s.userId, cfg.year, s.station, s.start, s.end, over[0].deadline_ms, 3, 'struck', 1);
      } else insert.run(s.userId, cfg.year, s.station, s.start, s.end, s.end + DEADLINE_MS, 0, 'open', 0);
    }
    const del = db.prepare('DELETE FROM operating_sessions WHERE id = ?');
    for (const o of old) {
      if (claimed.has(o.id)) continue;
      const live = merged.filter((s) => overlaps(o, s));
      const stillBooked = live.length > 0;
      // a strike is never silently dropped while its time is still booked, and a session that merely grew into the
      // future (not ended yet) is left alone until it ends
      if (stillBooked && ((o.status === 'struck' && !o.cleared) || live.some((s) => !ended.includes(s)))) continue;
      if (stillBooked && o.status === 'struck') continue; // neutral row of a split: keep, it blocks duplicates
      del.run(o.id);
    }
  })();
}

/**
 * Is there a log from this user for this station, uploaded after the session started? Once the final reminder has been
 * sent (the deadline is then fixed) it also has to be before the deadline.
 */
function hasLog(ctx: Ctx, s: SessionRow): boolean {
  const before = s.stage >= 3 ? new Date(s.deadline_ms).toISOString() : '9999';
  return !!ctx.db
    .prepare('SELECT 1 FROM log_receipts WHERE user_id = ? AND station_callsign = ? AND created_at >= ? AND created_at < ?')
    .get(s.user_id, s.station_callsign, new Date(s.start_ms).toISOString(), before);
}
const setSatisfied = (ctx: Ctx, id: number) => ctx.db.prepare("UPDATE operating_sessions SET status = 'satisfied' WHERE id = ? AND status = 'open'").run(id);

/** Mark every open session that a log covers (called right after an upload and before showing the status). */
export function settleLogs(ctx: Ctx, userId: number) {
  syncSessions(ctx, userId);
  const open = ctx.db.prepare("SELECT * FROM operating_sessions WHERE user_id = ? AND status = 'open'").all(userId) as SessionRow[];
  for (const s of open) if (hasLog(ctx, s)) setSatisfied(ctx, s.id);
}

const resolved = (ctx: Ctx, userId: number) =>
  ctx.db.prepare('SELECT * FROM operating_sessions WHERE user_id = ? AND event_year = ? ORDER BY end_ms, id').all(userId, ctx.cfg.year) as SessionRow[];

/** Current missed deadlines in a row (as shown to the user and the admin). */
export function strikeCount(ctx: Ctx, userId: number): number {
  let run = 0;
  for (const s of resolved(ctx, userId)) {
    if (s.status === 'satisfied') run = 0;
    else if (s.status === 'struck' && !s.cleared) run++;
  }
  return run;
}

/** A ban needs three CONSECUTIVE sessions struck: a still-undecided session in between interrupts the row. */
function deservesBan(ctx: Ctx, userId: number): boolean {
  let run = 0;
  for (const s of resolved(ctx, userId)) {
    if (s.status === 'struck') {
      if (!s.cleared && ++run >= STRIKE_LIMIT) return true;
    } else run = 0;
  }
  return false;
}

const url = (ctx: Ctx, path: string) => `${ctx.publicUrl.replace(/\/+$/, '')}${path}`;

function ban(ctx: Ctx, u: UserRow) {
  const { db } = ctx;
  const nowIso = new Date(ctx.now()).toISOString().replace('.000Z', 'Z');
  const rows = db.transaction(() => {
    db.prepare('UPDATE users SET banned = 1 WHERE id = ?').run(u.id);
    db.prepare('DELETE FROM trusted_devices WHERE user_id = ?').run(u.id);
    // blocks that have not started yet are freed for others
    const future = db
      .prepare('SELECT id, station_callsign, slot_start_utc AS slot FROM bookings WHERE user_id = ? AND event_year = ? AND slot_start_utc >= ?')
      .all(u.id, ctx.cfg.year, nowIso) as { id: number; station_callsign: string; slot: string }[];
    const del = db.prepare('DELETE FROM bookings WHERE id = ?');
    for (const r of future) del.run(r.id);
    return future;
  })();
  const cancelledBlocks = new Set(rows.map((r) => `${r.station_callsign}|${r.slot}`)).size;
  if (rows.length) ctx.hub.broadcast({ type: 'booking.deleted', ids: rows.map((r) => r.id), stations: [...new Set(rows.map((r) => r.station_callsign))] });
  if (u.email) ctx.mailer.enqueue(banEmail(u.email, { callsign: u.callsign, firstName: u.first_name }, url(ctx, '/send-log'), asLang(u.lang), ctx.publicUrl, cancelledBlocks));
  if (ctx.adminEmail) {
    const admin = db.prepare("SELECT lang FROM users WHERE callsign = 'admin'").get() as { lang: string } | undefined;
    ctx.mailer.enqueue(banAdminEmail(ctx.adminEmail, u.callsign, cancelledBlocks, url(ctx, '/admin'), asLang(admin?.lang), ctx.publicUrl));
  }
}

/** Bands and modes booked inside a session (config order), for the log mails. Empty when the bookings are gone. */
export function sessionTags(ctx: Ctx, userId: number, station: string, startMs: number, endMs: number): { bands: string[]; modes: string[]; pairs: { band: string; mode: string }[] } {
  const rows = ctx.db
    .prepare('SELECT DISTINCT band, mode FROM bookings WHERE event_year = ? AND user_id = ? AND station_callsign = ? AND slot_start_utc >= ? AND slot_start_utc < ?')
    .all(ctx.cfg.year, userId, station, new Date(startMs).toISOString().replace('.000Z', 'Z'), new Date(endMs).toISOString().replace('.000Z', 'Z')) as { band: string; mode: string }[];
  const order = (list: string[], all: string[]) => [...new Set(list)].sort((a, b) => (all.indexOf(a) + 1 || 999) - (all.indexOf(b) + 1 || 999));
  const pairs = rows.sort((a, b) => (ctx.cfg.bands.indexOf(a.band) - ctx.cfg.bands.indexOf(b.band)) || (ctx.cfg.modes.indexOf(a.mode) - ctx.cfg.modes.indexOf(b.mode)));
  return { bands: order(rows.map((r) => r.band), ctx.cfg.bands), modes: order(rows.map((r) => r.mode), ctx.cfg.modes), pairs };
}

export const START_NOTICE_MS = HOUR;

/**
 * "Your session starts in one hour": one mail per session (contiguous blocks of one user on one station), keyed by its
 * start, so a moved session is announced for its new time and a restart never repeats it. Nothing is sent once it has
 * started, or when the operator booked it less than an hour ahead (the confirmation already covers that).
 */
async function sendStartReminders(ctx: Ctx) {
  const { db, cfg } = ctx;
  const blocks = () =>
    db
      .prepare(
        `SELECT user_id, station_callsign AS station, slot_start_utc AS slot, band, mode, created_at, by_admin FROM bookings
         WHERE event_year = ? AND user_id IN (SELECT id FROM users WHERE role <> 'admin' AND banned = 0)
         ORDER BY user_id, station_callsign, slot_start_utc`,
      )
      .all(cfg.year) as { user_id: number; station: string; slot: string; band: string; mode: string; created_at: string; by_admin: number }[];
  const sessions = () => {
    const out: { userId: number; station: string; start: number; end: number; bands: Set<string>; modes: Set<string>; pairs: { band: string; mode: string }[]; bookedAt: number; byAdmin: boolean }[] = [];
    for (const b of blocks()) {
      const start = Date.parse(b.slot);
      const last = out[out.length - 1];
      const same = last && last.userId === b.user_id && last.station === b.station;
      if (same && last.end - SLOT_MS === start) {
        // another mode of the slot just seen: a slot is counted once
        last.bands.add(b.band);
        last.modes.add(b.mode);
        if (!last.pairs.some((x) => x.band === b.band && x.mode === b.mode)) last.pairs.push({ band: b.band, mode: b.mode });
      } else if (same && last.end === start) {
        last.end = start + SLOT_MS;
        last.bands.add(b.band);
        last.modes.add(b.mode);
        if (!last.pairs.some((x) => x.band === b.band && x.mode === b.mode)) last.pairs.push({ band: b.band, mode: b.mode });
      } else
        out.push({ userId: b.user_id, station: b.station, start, end: start + SLOT_MS, bands: new Set([b.band]), modes: new Set([b.mode]), pairs: [{ band: b.band, mode: b.mode }], bookedAt: Date.parse(b.created_at), byAdmin: b.by_admin === 1 });
    }
    return out;
  };
  const all = sessions();
  // forget announcements of sessions that were cancelled or moved before they began
  const keys = new Set(all.map((s) => `${s.userId}|${s.station}|${s.start}`));
  const sent = db.prepare('SELECT user_id, station_callsign AS station, start_ms FROM start_reminders WHERE start_ms > ?').all(ctx.now()) as { user_id: number; station: string; start_ms: number }[];
  for (const r of sent)
    if (!keys.has(`${r.user_id}|${r.station}|${r.start_ms}`))
      db.prepare('DELETE FROM start_reminders WHERE user_id = ? AND station_callsign = ? AND start_ms = ?').run(r.user_id, r.station, r.start_ms);

  const due = all.filter((s) => s.start > ctx.now() && s.start - ctx.now() <= START_NOTICE_MS);
  for (const s of due) {
    if (s.start <= ctx.now()) continue; // started while an earlier mail was being sent
    if (!s.byAdmin && s.bookedAt > s.start - START_NOTICE_MS) continue;
    if (db.prepare('SELECT 1 FROM start_reminders WHERE user_id = ? AND station_callsign = ? AND start_ms = ?').get(s.userId, s.station, s.start)) continue;
    // still booked? (it may have been cancelled during an earlier send)
    if (!sessions().some((x) => x.userId === s.userId && x.station === s.station && x.start === s.start)) continue;
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(s.userId) as UserRow | undefined;
    if (!u || !u.email || (!u.email_verified && !u.legacy)) continue;
    const mail = startReminderEmail(
      u.email,
      { operator: u.callsign, firstName: u.first_name, station: s.station, startMs: s.start, endMs: s.end, bands: [...s.bands], modes: [...s.modes], pairs: s.pairs, mhz: ctx.cfg.bandMhz },
      url(ctx, '/my-slots'),
      asLang(u.lang),
      ctx.publicUrl,
    );
    if (await ctx.mailer.send(mail))
      db.prepare('INSERT OR IGNORE INTO start_reminders(user_id, station_callsign, start_ms) VALUES (?,?,?)').run(s.userId, s.station, s.start);
  }
}

const running = new WeakSet<Ctx>();

/** One scheduler pass: reminders, strikes, bans. Safe to call at any time and after any downtime. */
export async function runReminders(ctx: Ctx): Promise<void> {
  if (running.has(ctx)) return; // a slow mail server must not cause a second, overlapping pass
  running.add(ctx);
  try {
    const { db } = ctx;
    releaseOldBans(ctx);
    await sendStartReminders(ctx);
    syncSessions(ctx);
    const userById = db.prepare('SELECT * FROM users WHERE id = ?');
    const open = db
      .prepare("SELECT * FROM operating_sessions WHERE status = 'open' AND event_year = ? ORDER BY end_ms, id")
      .all(ctx.cfg.year) as SessionRow[];
    for (const row of open) {
      // re-read: things may have changed while an earlier mail was being sent
      const s = db.prepare("SELECT * FROM operating_sessions WHERE id = ? AND status = 'open'").get(row.id) as SessionRow | undefined;
      if (!s) continue;
      if (hasLog(ctx, s)) {
        setSatisfied(ctx, s.id);
        continue;
      }
      const u = userById.get(s.user_id) as UserRow | undefined;
      if (!u || !u.email || (!u.email_verified && !u.legacy)) continue; // cannot be reminded, so never struck
      const now = ctx.now();
      const due = REMIND_AT_H.filter((h) => now - s.end_ms >= h * HOUR).length;
      const session = {
        operator: u.callsign, firstName: u.first_name, station: s.station_callsign, startMs: s.start_ms, endMs: s.end_ms,
        ...sessionTags(ctx, u.id, s.station_callsign, s.start_ms, s.end_ms), mhz: ctx.cfg.bandMhz,
      };
      if (due > s.stage) {
        // only the latest due reminder; a late final one comes with a grace period
        const late = due === 3 && now > s.end_ms + REMIND_AT_H[2] * HOUR + LATE_MS;
        const deadlineMs = late ? now + GRACE_MS : s.end_ms + DEADLINE_MS;
        const mail = logReminderEmail(
          u.email,
          { ...session, stage: due, deadlineMs, hoursLeft: Math.max(1, Math.round((deadlineMs - now) / HOUR)), strikes: strikeCount(ctx, u.id) },
          url(ctx, '/send-log'),
          asLang(u.lang),
          ctx.publicUrl,
        );
        // recorded only after the mail server accepted it; otherwise it is retried on the next pass
        if (await ctx.mailer.send(mail))
          db.prepare("UPDATE operating_sessions SET stage = ?, deadline_ms = ? WHERE id = ? AND status = 'open' AND end_ms = ?").run(due, deadlineMs, s.id, s.end_ms);
      } else if (s.stage >= 3 && now >= s.deadline_ms) {
        db.prepare("UPDATE operating_sessions SET status = 'struck' WHERE id = ?").run(s.id);
        ctx.mailer.enqueue(strikeEmail(u.email, { ...session, strikes: strikeCount(ctx, u.id) }, url(ctx, '/send-log'), asLang(u.lang), ctx.publicUrl));
      }
    }
    const candidates = db
      .prepare("SELECT * FROM users WHERE banned = 0 AND role <> 'admin' AND id IN (SELECT user_id FROM operating_sessions WHERE status = 'struck' AND cleared = 0 AND event_year = ?)")
      .all(ctx.cfg.year) as UserRow[];
    for (const u of candidates) if (deservesBan(ctx, u.id)) ban(ctx, u);
  } finally {
    running.delete(ctx);
  }
}
