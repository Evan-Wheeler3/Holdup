// Local file storage for renders, thumbnails, frames and other assets.
// Files are content-addressed: key = "<prefix>/<sha256><ext>", so identical bytes are stored once and a
// stored file can always be re-verified against the checksum recorded at approval time.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { config } from "../config.js";

export interface StoredFile {
  key: string;
  sha256: string;
  bytes: number;
}

/** Absolute path of the storage root (STORAGE_DIR, resolved against the process working directory). */
export function storageRoot(): string {
  return resolve(config().STORAGE_DIR);
}

/** Absolute path for a storage key. Rejects keys that would escape the storage root. */
export function pathForKey(key: string): string {
  if (!key || key.includes("\0") || isAbsolute(key)) throw new Error("invalid storage key");
  const root = storageRoot();
  const path = resolve(root, key);
  const rel = relative(root, path);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error("invalid storage key");
  return path;
}

/** SHA-256 and size of a file, streamed (renders can be large). */
export async function sha256File(path: string): Promise<{ sha256: string; bytes: number }> {
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer);
    bytes += (chunk as Buffer).length;
  }
  return { sha256: hash.digest("hex"), bytes };
}

const MIME: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".m4v": "video/x-m4v",
  ".mkv": "video/x-matroska",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".json": "application/json",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".srt": "application/x-subrip",
  ".vtt": "text/vtt",
  ".pdf": "application/pdf",
};

export function mimeFor(path: string): string {
  return MIME[extname(path).toLowerCase()] ?? "application/octet-stream";
}

function safeSegment(s: string): string {
  const cleaned = s.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "_");
  return cleaned || "_";
}

/** Copy a file into storage under `prefix` (e.g. "HU-012/render"). Idempotent for identical content. */
export async function putFile(srcPath: string, prefix: string): Promise<StoredFile> {
  const { sha256, bytes } = await sha256File(srcPath);
  const ext = extname(srcPath).toLowerCase().replace(/[^a-z0-9.]/g, "");
  const dir = prefix.split(/[\\/]+/).filter(Boolean).map(safeSegment).join("/");
  const key = `${dir ? `${dir}/` : ""}${sha256}${ext}`;
  const dest = pathForKey(key);

  const existing = await stat(dest).catch(() => null);
  if (existing?.isFile() && existing.size === bytes) {
    const check = await sha256File(dest);
    if (check.sha256 === sha256) return { key, sha256, bytes };
  }

  await mkdir(dirname(dest), { recursive: true });
  const tmp = `${dest}.tmp-${process.pid}-${Date.now()}`;
  try {
    await copyFile(srcPath, tmp);
    const copied = await sha256File(tmp);
    if (copied.sha256 !== sha256) throw new Error("file changed while being stored; try again");
    await rename(tmp, dest);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
  return { key, sha256, bytes };
}
