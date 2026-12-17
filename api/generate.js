// Optional: writes questions with Claude when ANTHROPIC_API_KEY is set in Vercel.
// Uses Anthropic API billing (pay per use), not a Claude.ai subscription.
import { route, checkWrite, readJson, HttpError, currentUser, storageReady, rateLimit, clientIp } from "./_lib.js";

const MODEL = process.env.ANTHROPIC_MODEL || "claude-haiku-5-5";

const RULES = `Rules:
- Each question has exactly 4 options and exactly one correct option.
- Wrong options must be plausible and from the same category as the right one.
- Test understanding of important facts, definitions, functions, processes, causes and effects, and key numbers. Skip trivia about formatting, authors, page numbers or slide titles.
- Every question must make sense on its own. Never say "according to the text", "in the slide" or "in the image".
- No "all of the above" or "none of the above". Keep options short.
- Give each question a short topic name (2-4 words); reuse topic names for related questions.
- "hint" is a short panorama (2-3 sentences) of the bigger picture around the concept that guides a student who chose wrong towards the answer. It must NOT contain the answer or any word of it.
- "why" is one or two sentences explaining why the answer is right.
Return only JSON in this exact shape:
{"questions":[{"topic":"...","q":"...","options":["...","...","...","..."],"answer":0,"hint":"...","why":"..."}]}
"answer" is the 0-based index of the correct option.`;

// Who may spend the site owner's AI credit: anyone with the access code, or (when accounts are on) signed-in users.
async function allowed(req, body) {
  const code = process.env.ACCESS_CODE;
  if (code && typeof body.code === "string" && body.code.length === code.length && body.code === code) return "code";
  if (storageReady()) {
    const user = await currentUser(req);
    if (user) return user.id;
    if (!code) throw new HttpError(401, "Sign in to use the AI question writer.");
  }
  if (code) throw new HttpError(401, "Wrong access code. Ask the site owner for it.");
  return "open";
}

export default route(async (req, res) => {
  if (req.method !== "POST") throw new HttpError(405, "Use POST.");
  checkWrite(req);
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new HttpError(503, "AI is not set up on this site. Use the free question maker.");
  const body = await readJson(req);
  const who = await allowed(req, body);
  if (storageReady()) await rateLimit("ai", who === "open" || who === "code" ? clientIp(req) : who, 40, 3600);

  const n = Math.max(1, Math.min(20, parseInt(body.n, 10) || 10));
  const title = String(body.title || "study notes").slice(0, 120);
  const label = String(body.label || "").slice(0, 60);
  const material = String(body.material || "").slice(0, 40000);
  const images = Array.isArray(body.images) ? body.images.slice(0, 4).filter((s) => typeof s === "string" && s.length < 1_200_000) : [];
  const avoid = Array.isArray(body.avoid) ? body.avoid.slice(0, 30).map((s) => "- " + String(s).slice(0, 100)).join("\n") : "";
  if (!material.trim() && !images.length) return res.status(400).json({ error: "Nothing to write questions from." });

  const task = images.length
    ? `The attached images come from a student's study material "${title}" (${label}): diagrams, labelled figures, tables or slides. Write ${n} multiple-choice revision questions that test what the images teach. Each question must be answerable WITHOUT seeing the image, so describe what you refer to in words. Skip logos and decoration.`
    : `Write ${n} multiple-choice revision questions that help a student learn the material below (${label} of "${title}").`;
  const text = `${task}\n\n${RULES}${avoid ? `\n\nDon't repeat these questions:\n${avoid}` : ""}${material ? `\n\nMaterial:\n<<<\n${material}\n>>>` : ""}`;

  const content = images.map((data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } }));
  content.push({ type: "text", text });

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL, max_tokens: 8000, messages: [{ role: "user", content }] }),
    });
    if (r.status === 429) return res.status(429).json({ error: "The AI is busy or the usage limit was reached. Try again in a minute." });
    if (!r.ok) return res.status(502).json({ error: `The AI service returned an error (${r.status}).` });
    const data = await r.json();
    const out = (data.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
    const from = out.indexOf("{");
    const to = out.lastIndexOf("}");
    if (from < 0 || to <= from) return res.status(502).json({ error: "The AI answer could not be read. Try again." });
    let parsed;
    try {
      parsed = JSON.parse(out.slice(from, to + 1));
    } catch {
      return res.status(502).json({ error: "The AI answer could not be read. Try again." });
    }
    return res.status(200).json(parsed);
  } catch {
    return res.status(502).json({ error: "Couldn't reach the AI service. Try again." });
  }
});
