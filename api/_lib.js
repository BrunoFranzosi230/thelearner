// Shared helpers for the API routes: storage (Upstash Redis over REST), sessions, rate limits and request checks.
// Files that start with "_" are not exposed as routes by Vercel.
import crypto from "node:crypto";
import zlib from "node:zlib";

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "";
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";

export const SESSION_DAYS = 30;
const SESSION_COOKIE = "__Host-tl_sess";
const MAX_BODY = 4 * 1024 * 1024;

export function storageReady() {
  return Boolean(REDIS_URL && REDIS_TOKEN);
}

export function googleReady() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

/** Runs one Redis command, for example redis(["SET", "k", "v", "EX", 60]). */
export async function redis(command) {
  if (!storageReady()) throw new HttpError(503, "Accounts are not set up on this site yet.");
  const r = await fetch(REDIS_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(command.map(String)),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.error) throw new HttpError(503, "The account storage is not answering. Try again in a minute.");
  return data.result;
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Wraps a route: sets safe headers and turns errors into JSON answers without leaking details. */
export function route(handler) {
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      await handler(req, res);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      const message = e instanceof HttpError ? e.message : "Something went wrong. Try again.";
      if (!(e instanceof HttpError)) console.error("api error", e && e.name);
      if (!res.headersSent) res.status(status).json({ error: message });
    }
  };
}

/** Rejects cross-site writes: the request must come from this site and carry our header. */
export function checkWrite(req) {
  if (req.headers["x-tl"] !== "1") throw new HttpError(403, "Request blocked.");
  const origin = req.headers.origin;
  if (origin) {
    const host = req.headers["x-forwarded-host"] || req.headers.host;
    let ok = false;
    try { ok = new URL(origin).host === host; } catch { ok = false; }
    if (!ok) throw new HttpError(403, "Request blocked.");
  }
}

export async function readJson(req) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
  let raw = req.body;
  if (raw === undefined) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) throw new HttpError(413, "That is too much data to save at once.");
      chunks.push(c);
    }
    raw = Buffer.concat(chunks).toString("utf8");
  }
  if (Buffer.isBuffer(raw)) raw = raw.toString("utf8");
  if (typeof raw === "string" && raw.length > MAX_BODY) throw new HttpError(413, "That is too much data to save at once.");
  try {
    return JSON.parse(raw || "{}");
  } catch {
    throw new HttpError(400, "Bad request.");
  }
}

export function clientIp(req) {
  const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return String(req.headers["x-real-ip"] || fwd || (req.socket && req.socket.remoteAddress) || "unknown").slice(0, 64);
}

/** Allows `limit` hits per `windowSec` for a key; throws 429 above that. */
export async function rateLimit(bucket, key, limit, windowSec) {
  const k = `rl:${bucket}:${sha256(String(key)).slice(0, 32)}`;
  const n = await redis(["INCR", k]);
  if (n === 1) await redis(["EXPIRE", k, windowSec]);
  if (n > limit) throw new HttpError(429, "Too many attempts. Wait a few minutes and try again.");
}

export function sha256(s) {
  return crypto.createHash("sha256").update(s).digest("hex");
}

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || "").split(";").forEach((part) => {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

export function setCookie(res, name, value, maxAgeSec) {
  const prev = res.getHeader("Set-Cookie");
  const list = Array.isArray(prev) ? prev : prev ? [String(prev)] : [];
  list.push(`${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`);
  res.setHeader("Set-Cookie", list);
}

export function getCookie(req, name) {
  return parseCookies(req)[name];
}

export async function startSession(res, userId) {
  const token = randomToken(32);
  await redis(["SET", `sess:${sha256(token)}`, userId, "EX", SESSION_DAYS * 86400]);
  setCookie(res, SESSION_COOKIE, token, SESSION_DAYS * 86400);
}

export async function endSession(req, res) {
  const token = getCookie(req, SESSION_COOKIE);
  if (token) await redis(["DEL", `sess:${sha256(token)}`]);
  setCookie(res, SESSION_COOKIE, "", 0);
}

/** Returns the signed-in user, or null. */
export async function currentUser(req) {
  if (!storageReady()) return null;
  const token = getCookie(req, SESSION_COOKIE);
  if (!token || token.length > 100) return null;
  const id = await redis(["GET", `sess:${sha256(token)}`]);
  if (!id) return null;
  return getUser(id);
}

export async function requireUser(req) {
  const u = await currentUser(req);
  if (!u) throw new HttpError(401, "Please sign in again.");
  return u;
}

export async function getUser(id) {
  const raw = await redis(["GET", `user:${id}`]);
  return raw ? JSON.parse(raw) : null;
}

export async function saveUser(user) {
  await redis(["SET", `user:${user.id}`, JSON.stringify(user)]);
}

export function publicUser(u) {
  return { id: u.id, email: u.email, name: u.name || "", google: Boolean(u.google), password: Boolean(u.pw) };
}

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export function hashPassword(password, saltB64) {
  const salt = saltB64 ? Buffer.from(saltB64, "base64") : crypto.randomBytes(16);
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password).normalize("NFKC"), salt, 32, SCRYPT, (err, key) => {
      if (err) reject(err);
      else resolve({ salt: salt.toString("base64"), hash: key.toString("base64") });
    });
  });
}

export async function checkPassword(password, pw) {
  const { hash } = await hashPassword(password, pw.salt);
  const a = Buffer.from(hash, "base64");
  const b = Buffer.from(pw.hash, "base64");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function pack(text) {
  return zlib.gzipSync(Buffer.from(text, "utf8")).toString("base64");
}

export function unpack(b64) {
  return zlib.gunzipSync(Buffer.from(b64, "base64")).toString("utf8");
}
