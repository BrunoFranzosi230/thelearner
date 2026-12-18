// Accounts with e-mail and password.
// GET  /api/auth                      -> who is signed in
// POST /api/auth {action:"register"}  -> create an account and sign in
// POST /api/auth {action:"login"}     -> sign in
// POST /api/auth {action:"logout"}    -> sign out
import {
  route, checkWrite, readJson, HttpError, redis, rateLimit, clientIp, storageReady, googleReady,
  currentUser, requireUser, startSession, endSession, saveUser, getUser, publicUser, hashPassword, checkPassword, randomToken,
} from "./_lib.js";

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
let dummy = null; // a fixed hash so unknown e-mails take as long to check as real ones

function cleanEmail(v) {
  const e = String(v || "").trim().toLowerCase();
  if (e.length > 254 || !EMAIL.test(e)) throw new HttpError(400, "Type a valid e-mail address.");
  return e;
}

function cleanPassword(v) {
  const p = String(v || "");
  if (p.length < 8) throw new HttpError(400, "Use a password with at least 8 characters.");
  if (p.length > 200) throw new HttpError(400, "That password is too long.");
  return p;
}

async function register(req, res, body) {
  const ip = clientIp(req);
  await rateLimit("reg", ip, 5, 3600);
  const email = cleanEmail(body.email);
  const password = cleanPassword(body.password);
  const name = String(body.name || "").trim().slice(0, 60);
  const id = randomToken(12);
  const taken = await redis(["SET", `email:${email}`, id, "NX"]);
  if (taken !== "OK") throw new HttpError(409, "There is already an account with this e-mail. Sign in instead.");
  const pw = await hashPassword(password);
  const user = { id, email, name, pw, created: Date.now() };
  await saveUser(user);
  await startSession(res, id);
  res.status(200).json({ user: publicUser(user) });
}

async function login(req, res, body) {
  const ip = clientIp(req);
  await rateLimit("login-ip", ip, 20, 900);
  const email = cleanEmail(body.email);
  await rateLimit("login-email", email, 8, 900);
  const password = String(body.password || "").slice(0, 200);
  const id = await redis(["GET", `email:${email}`]);
  const user = id ? await getUser(id) : null;
  if (!user || !user.pw) {
    dummy = dummy || (await hashPassword("not-a-real-password"));
    await checkPassword(password, dummy);
    throw new HttpError(401, "Wrong e-mail or password.");
  }
  if (!(await checkPassword(password, user.pw))) throw new HttpError(401, "Wrong e-mail or password.");
  await startSession(res, user.id);
  res.status(200).json({ user: publicUser(user) });
}

// Deletes the account and everything stored for it (LGPD / GDPR right to erasure).
async function removeAccount(req, res) {
  const user = await requireUser(req);
  await rateLimit("delete", user.id, 5, 3600);
  const keys = [`user:${user.id}`, `email:${user.email}`, `prog:${user.id}:s`, `prog:${user.id}:l`, `prog:${user.id}:t`];
  if (user.google) keys.push(`gsub:${user.google}`);
  for (const k of keys) await redis(["DEL", k]);
  await endSession(req, res);
  res.status(200).json({ user: null, deleted: true });
}

export default route(async (req, res) => {
  if (req.method === "GET") {
    const user = await currentUser(req);
    return res.status(200).json({ user: user ? publicUser(user) : null, accounts: storageReady(), google: storageReady() && googleReady() });
  }
  if (req.method !== "POST") throw new HttpError(405, "Method not allowed.");
  checkWrite(req);
  const body = await readJson(req);
  if (body.action === "register") return register(req, res, body);
  if (body.action === "login") return login(req, res, body);
  if (body.action === "delete") return removeAccount(req, res);
  if (body.action === "logout") {
    await endSession(req, res);
    return res.status(200).json({ user: null });
  }
  throw new HttpError(400, "Bad request.");
});
