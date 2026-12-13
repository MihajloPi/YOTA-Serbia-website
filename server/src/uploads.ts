import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * An upload that announces more bytes than the route allows is answered at once with a clean 413. The rest of the
 * request is read and thrown away (not stored), so the client receives the answer instead of a reset connection.
 * Returns the reply when it refused the request (hand it back from the hook), otherwise undefined.
 */
export function refuseOversize(req: FastifyRequest, reply: FastifyReply, limit: number): FastifyReply | undefined {
  const announced = Number(req.headers['content-length']);
  if (!Number.isFinite(announced) || announced <= limit) return undefined;
  req.raw.resume();
  return reply
    .code(413)
    .send({ error: 'payload_too_large', message: `The file is too large (at most ${Math.floor(limit / (1024 * 1024))} MB).` });
}
