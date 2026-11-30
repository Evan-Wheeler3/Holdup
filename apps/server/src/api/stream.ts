import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { FastifyReply, FastifyRequest } from "fastify";

/** Stream a file with HTTP Range support (mobile Safari requires it for <video>). */
export async function streamFile(req: FastifyRequest, reply: FastifyReply, path: string, mime: string) {
  const { size } = await stat(path);
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? "");
  reply.header("accept-ranges", "bytes").header("content-type", mime).header("cache-control", "private, max-age=300");
  if (range) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) return reply.status(416).header("content-range", `bytes */${size}`).send();
    reply.status(206).header("content-range", `bytes ${start}-${end}/${size}`).header("content-length", end - start + 1);
    return reply.send(createReadStream(path, { start, end }));
  }
  reply.header("content-length", size);
  return reply.send(createReadStream(path));
}
