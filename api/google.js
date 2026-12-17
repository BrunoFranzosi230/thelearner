// Sign in with Google (OAuth 2.0 authorization code flow with PKCE and a one-time state).
// GET /api/google          -> sends the browser to Google
// GET /api/google?code=... -> Google sends the browser back here
import crypto from "node:crypto";
import {
  route, HttpError, redis, rateLimit, clientIp, googleReady, storageReady,
  startSession, saveUser, getUser, randomToken, setCookie, getCookie, sha256,
} from "./_lib.js";

const STATE_COOKIE = "__Host-tl_oauth";

function siteOrigin(req) {
  if (process.env.SITE_URL) {
    let url = process.env.SITE_URL;
    while (url.endsWith("/")) url = url.slice(0, -1);
    return url;
  }
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "");
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) throw new HttpError(400, "Bad request.");
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  return `${local ? "http" : "https"}://${host}`;
}

function back(res, origin, status) {
  res.statusCode = 302;
  res.setHeader("Location", `${origin}/?login=${status}`);
  res.end();
}

async function start(req, res, origin) {
  await rateLimit("google-start", clientIp(req), 30, 600);
  const state = randomToken(24);
  const verifier = randomToken(48);
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  await redis(["SET", `oauth:${sha256(state)}`, verifier, "EX", 600]);
  setCookie(res, STATE_COOKIE, state, 600);
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: `${origin}/api/google`,
    response_type: "code",
    scope: "openid email profile",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  res.statusCode = 302;
  res.setHeader("Location", `https://accounts.google.com/o/oauth2/v2/auth?${q}`);
  res.end();
}

async function finish(req, res, origin) {
  const state = String(req.query.state || "");
  const cookieState = getCookie(req, STATE_COOKIE) || "";
  setCookie(res, STATE_COOKIE, "", 0);
  const a = Buffer.from(state);
  const b = Buffer.from(cookieState);
  if (!state || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return back(res, origin, "error");
  const key = `oauth:${sha256(state)}`;
  const verifier = await redis(["GET", key]);
  await redis(["DEL", key]);
  if (!verifier) return back(res, origin, "error");

  const tr = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: String(req.query.code || "").slice(0, 2000),
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${origin}/api/google`,
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
  });
  if (!tr.ok) return back(res, origin, "error");
  const tokens = await tr.json();
  // The ID token comes straight from Google over TLS, so its claims can be read without a second check.
  const claims = JSON.parse(Buffer.from(String(tokens.id_token || "").split(".")[1] || "", "base64url").toString("utf8") || "{}");
  const issuerOk = claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com";
  if (!issuerOk || claims.aud !== process.env.GOOGLE_CLIENT_ID || !claims.sub || claims.exp * 1000 < Date.now()) return back(res, origin, "error");
  if (!claims.email || claims.email_verified !== true) return back(res, origin, "unverified");

  const email = String(claims.email).toLowerCase();
  let id = await redis(["GET", `gsub:${claims.sub}`]);
  if (!id) id = await redis(["GET", `email:${email}`]);
  let user = id ? await getUser(id) : null;
  if (!user) {
    id = randomToken(12);
    const taken = await redis(["SET", `email:${email}`, id, "NX"]);
    if (taken !== "OK") id = await redis(["GET", `email:${email}`]);
    user = (await getUser(id)) || { id, email, name: String(claims.name || "").slice(0, 60), created: Date.now() };
  }
  if (user.google !== claims.sub) {
    user.google = claims.sub;
    if (!user.name) user.name = String(claims.name || "").slice(0, 60);
    await saveUser(user);
  }
  await redis(["SET", `gsub:${claims.sub}`, user.id]);
  await startSession(res, user.id);
  back(res, origin, "ok");
}

export default route(async (req, res) => {
  if (req.method !== "GET") throw new HttpError(405, "Method not allowed.");
  if (!storageReady() || !googleReady()) throw new HttpError(503, "Google sign-in is not set up on this site yet.");
  const origin = siteOrigin(req);
  if (req.query.error) return back(res, origin, "cancelled");
  if (req.query.code) return finish(req, res, origin);
  return start(req, res, origin);
});
