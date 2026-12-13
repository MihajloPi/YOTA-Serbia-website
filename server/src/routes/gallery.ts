/** Public gallery of received QSL cards. Everyone can look; only the admin uploads, edits and deletes. */
import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { type Ctx, requireAdmin } from '../ctx';
import { cleanText } from '../auth';
import { refuseOversize } from '../uploads';

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MAX_PIXELS = 40_000_000;
const MAX_SIDE = 3000;
const THUMB_SIDE = 480;

type Kind = 'jpeg' | 'png' | 'webp';
const EXT: Record<Kind, string> = { jpeg: 'jpg', png: 'png', webp: 'webp' };
const TYPES: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const FILE_RE = /^[a-f0-9]{32}(_t)?\.(jpg|png|webp)$/;

/** Decide the type from the file's magic bytes only (never from its name or declared MIME type). */
export function sniffImage(b: Buffer): Kind | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/**
 * Re-encode from pixels: EXIF (including GPS) and every other metadata block is dropped, the EXIF orientation is
 * applied first, and anything appended to the file (polyglots) disappears.
 */
async function processImage(input: Buffer, kind: Kind) {
  const open = () => sharp(input, { limitInputPixels: MAX_PIXELS, failOn: 'error' });
  const meta = await open().metadata();
  if (meta.format !== kind) throw new Error('format mismatch');
  const base = open().rotate().resize(MAX_SIDE, MAX_SIDE, { fit: 'inside', withoutEnlargement: true });
  const encoded = kind === 'jpeg' ? base.jpeg({ quality: 90 }) : kind === 'png' ? base.png() : base.webp({ quality: 90 });
  const full = await encoded.toBuffer({ resolveWithObject: true });
  const thumb = await open()
    .rotate()
    .resize(THUMB_SIDE, THUMB_SIDE, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();
  return { full: full.data, width: full.info.width, height: full.info.height, thumb };
}

interface Row {
  id: number;
  file: string;
  thumb: string;
  width: number;
  height: number;
  sender: string;
  card_date: string;
  note: string;
  created_at: string;
}
const publicImage = (r: Row) => ({
  id: r.id,
  url: `/api/gallery/files/${r.file}`,
  thumbUrl: `/api/gallery/files/${r.thumb}`,
  width: r.width,
  height: r.height,
  sender: r.sender,
  date: r.card_date,
  note: r.note,
});

export function galleryRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db } = ctx;
  const byId = (id: unknown) => db.prepare('SELECT * FROM gallery WHERE id = ?').get(Number(id) || 0) as Row | undefined;

  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

  app.get('/api/gallery', async () => ({
    images: (db.prepare('SELECT * FROM gallery ORDER BY id DESC').all() as Row[]).map(publicImage),
  }));

  app.get('/api/gallery/files/:name', async (req, reply) => {
    const name = (req.params as { name: string }).name;
    const m = FILE_RE.exec(name);
    const path = join(ctx.galleryDir, name);
    const known = m && db.prepare('SELECT 1 FROM gallery WHERE file = ? OR thumb = ?').get(name, name);
    if (!m || !known || !existsSync(path)) return reply.code(404).send({ error: 'not_found', message: 'Not found.' });
    return reply
      .header('Content-Type', TYPES[m[2]])
      .header('Content-Disposition', 'inline')
      .header('Cache-Control', 'public, max-age=86400')
      .send(createReadStream(path));
  });

  app.post(
    '/api/admin/gallery',
    {
      bodyLimit: MAX_UPLOAD_BYTES,
      config: { rawUpload: true },
      // authorise BEFORE the (large) body is read
      onRequest: async (req, reply) => {
        if (!requireAdmin(ctx, req, reply)) return reply;
        return refuseOversize(req, reply, MAX_UPLOAD_BYTES);
      },
    },
    async (req, reply) => {
      const body = req.body;
      const unsupported = () => reply.code(415).send({ error: 'unsupported_image', message: 'Only JPEG, PNG and WebP images are accepted.' });
      if (!Buffer.isBuffer(body) || !String(req.headers['content-type']).startsWith('application/octet-stream')) return unsupported();
      const kind = sniffImage(body);
      if (!kind) return unsupported();
      let img: Awaited<ReturnType<typeof processImage>>;
      try {
        img = await processImage(body, kind);
      } catch {
        return reply.code(400).send({ error: 'invalid_image', message: 'The image is damaged or too large in pixels.' });
      }
      const name = randomBytes(16).toString('hex');
      const file = `${name}.${EXT[kind]}`;
      const thumb = `${name}_t.webp`;
      await mkdir(ctx.galleryDir, { recursive: true });
      await writeFile(join(ctx.galleryDir, file), img.full);
      await writeFile(join(ctx.galleryDir, thumb), img.thumb);
      const id = db
        .prepare('INSERT INTO gallery(file, thumb, width, height, created_at) VALUES (?,?,?,?,?)')
        .run(file, thumb, img.width, img.height, new Date(ctx.now()).toISOString()).lastInsertRowid;
      return reply.code(201).send({ image: publicImage(byId(id)!) });
    },
  );

  app.patch('/api/admin/gallery/:id', async (req, reply) => {
    if (!requireAdmin(ctx, req, reply)) return reply;
    const row = byId((req.params as { id: string }).id);
    if (!row) return reply.code(404).send({ error: 'not_found', message: 'Image not found.' });
    const b = (req.body ?? {}) as Record<string, unknown>;
    const sender = cleanText(b.sender, 20);
    const note = cleanText(b.note, 200);
    const date = b.date === undefined || b.date === null ? '' : b.date;
    // a real calendar day, not just the right shape (2026-02-30 and 2026-13-01 are refused)
    const realDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
    if (sender === null || note === null || typeof date !== 'string' || (date !== '' && !realDay(date)))
      return reply.code(400).send({ error: 'invalid_caption', message: 'Caption: sender up to 20 characters, note up to 200, date YYYY-MM-DD.' });
    db.prepare('UPDATE gallery SET sender = ?, card_date = ?, note = ? WHERE id = ?').run(sender, date, note, row.id);
    return { image: publicImage(byId(row.id)!) };
  });

  app.delete('/api/admin/gallery/:id', async (req, reply) => {
    if (!requireAdmin(ctx, req, reply)) return reply;
    const row = byId((req.params as { id: string }).id);
    if (!row) return reply.code(404).send({ error: 'not_found', message: 'Image not found.' });
    db.prepare('DELETE FROM gallery WHERE id = ?').run(row.id);
    await Promise.all([row.file, row.thumb].map((f) => rm(join(ctx.galleryDir, f), { force: true })));
    return { ok: true };
  });
}
