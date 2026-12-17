// Saves and loads a signed-in student's progress.
// GET /api/progress -> {state, lib, t}
// PUT /api/progress {state, lib, t} -> {t}
import { route, checkWrite, readJson, HttpError, redis, rateLimit, requireUser, pack, unpack } from "./_lib.js";

const MAX_PACKED = 900 * 1024; // keeps each saved value well under the storage request limit

function packed(text, what) {
  if (typeof text !== "string") return null;
  try {
    JSON.parse(text);
  } catch {
    throw new HttpError(400, "Bad request.");
  }
  const p = pack(text);
  if (p.length > MAX_PACKED) {
    if (what === "lib") return "";
    throw new HttpError(413, "Your progress is too big to save online. Download a backup instead.");
  }
  return p;
}

export default route(async (req, res) => {
  const user = await requireUser(req);
  if (req.method === "GET") {
    const [s, l, t] = await Promise.all([redis(["GET", `prog:${user.id}:s`]), redis(["GET", `prog:${user.id}:l`]), redis(["GET", `prog:${user.id}:t`])]);
    return res.status(200).json({ state: s ? unpack(s) : null, lib: l ? unpack(l) : null, t: Number(t) || 0 });
  }
  if (req.method !== "PUT") throw new HttpError(405, "Method not allowed.");
  checkWrite(req);
  await rateLimit("save", user.id, 400, 3600);
  const body = await readJson(req);
  const s = packed(body.state, "state");
  if (!s) throw new HttpError(400, "Bad request.");
  const l = packed(body.lib, "lib");
  const t = Date.now();
  await redis(["SET", `prog:${user.id}:s`, s]);
  if (l !== null) await redis(l ? ["SET", `prog:${user.id}:l`, l] : ["DEL", `prog:${user.id}:l`]);
  await redis(["SET", `prog:${user.id}:t`, t]);
  res.status(200).json({ t, libSaved: l !== "" });
});
