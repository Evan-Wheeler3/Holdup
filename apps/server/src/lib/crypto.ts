import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { requireSecret } from "../config.js";

/** AES-256-GCM. Output: v1.<iv>.<tag>.<ciphertext> (base64url). */
export function encryptJson(value: unknown, keyB64 = requireSecret("CREDENTIALS_KEY")): string {
  const key = Buffer.from(keyB64, "base64");
  if (key.length !== 32) throw new Error("CREDENTIALS_KEY must be 32 bytes (base64)");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

export function decryptJson<T = unknown>(blob: string, keyB64 = requireSecret("CREDENTIALS_KEY")): T {
  const [v, iv, tag, ct] = blob.split(".");
  if (v !== "v1" || !iv || !tag || !ct) throw new Error("Unrecognized ciphertext format");
  const d = createDecipheriv("aes-256-gcm", Buffer.from(keyB64, "base64"), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  const pt = Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]);
  return JSON.parse(pt.toString("utf8")) as T;
}

export const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

export function hmac(data: string, secret = requireSecret("APP_SECRET")): string {
  return createHmac("sha256", secret).update(data).digest("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a), bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");

/** Unambiguous code alphabet (no 0/O/1/I/L). */
const ALPHA = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export function randomCode(len: number): string {
  const b = randomBytes(len);
  let s = "";
  for (let i = 0; i < len; i++) s += ALPHA[b[i]! % ALPHA.length];
  return s;
}

export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  const h = scryptSync(pw, salt, 32);
  return `scrypt$${salt.toString("base64url")}$${h.toString("base64url")}`;
}
export function verifyPassword(pw: string, stored: string): boolean {
  const [alg, salt, h] = stored.split("$");
  if (alg !== "scrypt" || !salt || !h) return false;
  const got = scryptSync(pw, Buffer.from(salt, "base64url"), 32);
  return safeEqual(got.toString("base64url"), h);
}
