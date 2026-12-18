"use strict";
let LANG = "en";
try {
  LANG =
    localStorage.getItem("thelearner.lang") ||
    ((navigator.language || "").toLowerCase().startsWith("pt") ? "pt" : "en");
} catch {
  LANG = (navigator.language || "").toLowerCase().startsWith("pt") ? "pt" : "en";
}
const PT = JSON.parse(document.getElementById("ptData").textContent);
function T(en, v) {
  if (LANG === "pt" && !PT[en] && !v && typeof en === "string") {
    // messages with a number inside, e.g. from the server: "… your 5 AI searches …"
    const m = en.match(/\d+/);
    if (m) {
      const k = en.replace(m[0], "{n}");
      if (PT[k]) return PT[k].replace("{n}", m[0]);
    }
  }
  let s = LANG === "pt" && PT[en] ? PT[en] : en;
  if (v) s = s.replace(/\{(\w+)\}/g, (m, k) => (v[k] != null ? v[k] : m));
  return s;
}
// Fixed page text: remember the English once, then swap it whenever the language changes.
const STATIC = [];
(function collect() {
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      const p = n.parentElement;
      if (!p || p.closest("script,style,svg,pre")) return NodeFilter.FILTER_REJECT;
      return PT[n.nodeValue.trim()] ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  let n;
  while ((n = w.nextNode())) STATIC.push({ n, en: n.nodeValue.trim(), raw: n.nodeValue });
  document.querySelectorAll("[placeholder],[aria-label],[title]").forEach((el) =>
    ["placeholder", "aria-label", "title"].forEach((a) => {
      const v = el.getAttribute(a);
      if (v && PT[v]) STATIC.push({ el, a, en: v });
    }),
  );
  const md = document.querySelector('meta[name="description"]');
  if (md && PT[md.content]) STATIC.push({ el: md, a: "content", en: md.content });
})();
function applyStatic() {
  STATIC.forEach((s) => {
    if (s.n) s.n.nodeValue = s.raw.replace(s.en, T(s.en));
    else s.el.setAttribute(s.a, T(s.en));
  });
  document.documentElement.lang = LANG === "pt" ? "pt-BR" : "en";
  document
    .querySelectorAll(".lang button")
    .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.lang === LANG)));
  placeLangThumb();
  if (typeof placeSegThumbs === "function") requestAnimationFrame(placeSegThumbs);
}
function placeLangThumb() {
  // every EN/PT switch on the page (top bar and sign-in screen)
  document.querySelectorAll(".lang").forEach((box) => {
    const th = box.querySelector(".langthumb"),
      on = box.querySelector('button[aria-pressed="true"]');
    if (!th || !on || !on.offsetWidth) return;
    box.classList.add("hasthumb");
    th.style.width = on.offsetWidth + "px";
    th.style.transform = `translateX(${on.offsetLeft}px)`;
  });
}
const BANK = [];
const BUILTIN = { id: "ap", name: "A&P MCQ bank (519)", builtin: true, qs: BANK };
const DIAG = {
  id: "dg",
  name: "Exam diagrams",
  builtin: true,
  qs: JSON.parse(document.getElementById("diagData").textContent),
};
const DIAG_HASHES = JSON.parse(document.getElementById("hashData").textContent); // picture fingerprint -> diagram
const SESSION_LEN = 20;
const MIN = 60e3,
  DAY = 864e5;
const INTERVAL = [0, 10 * MIN, 1 * DAY, 3 * DAY, 7 * DAY, 16 * DAY, 35 * DAY]; // spacing for each memory box
const SECURE = 4;
let LS = "aprecall.v2",
  LSLIB = "aprecall.lib.v2"; // guest keys; a signed-in account gets its own keys
const S0 = () => ({
  deckId: null,
  mode: "mix",
  xp: 0,
  minutes: 30,
  history: {},
  mistakes: {},
  exams: {},
  decks: [],
  topics: {},
  stats: {},
  fixes: {},
  exam: "",
  journal: [],
  daily: { date: "", n: 0 },
  sess: { num: 1, n: 0, first: 0, found: 0, topics: {} },
});
function useStore(uid) {
  LS = uid ? "aprecall.v2.u." + uid : "aprecall.v2";
  LSLIB = uid ? "aprecall.lib.v2.u." + uid : "aprecall.lib.v2";
}
const $ = (id) => document.getElementById(id);
function stripMark(s) {
  s = s.trimEnd();
  for (const tag of ["(correct)", "*", "✓"]) {
    if (s.toLowerCase().endsWith(tag)) return s.slice(0, -tag.length).trimEnd();
  }
  return s;
}
function trimEndChars(s, chars) {
  let k = s.length;
  while (k > 0 && chars.includes(s[k - 1])) k--;
  return s.slice(0, k);
}
const noop = () => {};
const rand = () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296; // 0 <= x < 1

let S = {
  deckId: null,
  mode: "mix",
  xp: 0,
  minutes: 30,
  history: {},
  mistakes: {},
  exams: {},
  decks: [],
  topics: {},
  stats: {},
  fixes: {},
  exam: "",
  journal: [],
  daily: { date: "", n: 0 },
  sess: { num: 1, n: 0, first: 0, found: 0, topics: {} },
};
let LIB = []; // [{id,name,passages:[{t,x}]}]
let turn = 0,
  recent = [],
  cur = null;

/* ---------------- storage ---------------- */
function load() {
  try {
    const r = localStorage.getItem(LS);
    if (r) {
      const d = JSON.parse(r);
      if (d && d.stats) S = Object.assign(S, d);
    }
  } catch {
    /* optional step: ignore and carry on */
  }
  try {
    const r = localStorage.getItem(LSLIB);
    if (r) {
      const d = JSON.parse(r);
      if (Array.isArray(d)) LIB = d;
    }
  } catch {
    /* optional step: ignore and carry on */
  }
}
let saveT = null;
function save() {
  clearTimeout(saveT);
  queuePush();
  saveT = setTimeout(() => {
    try {
      localStorage.setItem(LS, JSON.stringify(S));
    } catch {
      $("backupMsg").className = "status err";
      $("backupMsg").textContent = T(
        "This browser's storage is full. Download a backup, then delete an old list.",
      );
    }
  }, 300);
}
function saveLib() {
  queuePush();
  try {
    localStorage.setItem(LSLIB, JSON.stringify(LIB));
    return true;
  } catch {
    return false;
  }
}
function today() {
  const d = new Date();
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}

/* ---------------- text helpers ---------------- */
const STOP = new Set(
  "a an the and or but of to in on at by for with from as is are was were be been being this that these those it its into than then there their they them which who whom whose what when where why how can could may might will would shall should does did not nor so such also only other some any each both all most more very much many same own about above after again against below between during before under over out up down off once here just too now one two three four five six seven eight nine ten has have had having your you our we he she his her him me my used use uses usually called known o os um uma uns umas de do da dos das no na nos nas em ao aos à às pelo pela pelos pelas por para com sem sob sobre entre até e ou mas nem que se como quando onde porque pois já não sim mais menos muito muita muitos muitas pouco pouca também só apenas ainda então assim isso isto esse essa esses essas este esta estes estas aquele aquela aqueles aquelas ele ela eles elas seu sua seus suas nosso nossa lhe lhes qual quais cujo cuja ser é são era eram foi foram será serão sendo sido estar está estão estava ter tem têm tinha haver há pode podem deve devem cada todo toda todos todas outro outra outros outras mesmo mesma tal tais vez vezes exemplo forma formas tipo tipos parte partes conforme segundo segunda primeiro primeira através durante após antes depois desde dentro fora contra sendo além define definem definido definida descreve descrevem refere referem chamado chamada chamados chamadas denominado denominada usado usada usados usadas utiliza utilizam permite permitem possui possuem faz fazem feito garante garantem envolve envolvem representa representam significa importante importantes principal principais geral grande grandes pequeno novo nova diferentes vários várias diversos diversas algum alguma alguns algumas nenhum nenhuma qualquer quaisquer sempre nunca bem mal aqui ali lá agora hoje bastante cerca etc quanto quanta quantos quantas tanto tanta controla controlam recebe recebem conduz conduzem forma formam contém contêm produz produzem regula regulam protege protegem transporta transportam liga ligam ocorre ocorrem atua atuam mostra mostram indica indicam mede medem divide dividem organiza organizam executa executam envolvem promove promovem prepara preparam fica ficam age agem leva levam libera liberam armazena armazenam estimula estimulam inibe inibem aumenta aumentam diminui diminuem reduz reduzem causa causam ajuda ajudam determina determinam estabelece estabelecem assegura asseguram dispõe dispõem prevê preveem trata tratam  following example examples true false correct statement best describes describe described term type types part parts main primary process name named refers refer occurs occur within through which whilst while include includes including given gives set sets name names way ways help helps make makes made able".split(
    " ",
  ),
);
function words(s) {
  return (
    String(s)
      .toLowerCase()
      .match(/[a-z][a-z0-9\-']*/g) || []
  );
}
function toks(s) {
  return words(s).filter((w) => w.length > 2 && !STOP.has(w));
}
function stem(w) {
  w = w.replace(/'s$/, "");
  if (w.length > 5) w = w.replace(/(ies|es|s|ing|ed|al|ic)$/, "");
  return w.slice(0, Math.max(4, Math.min(w.length, 8)));
}
function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}
function reEsc(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/* Blank out every word of the right answer so a hint never gives it away */
function answerStems(q, ans) {
  const ansText = ans.map((i) => q.o[i]).join(" ");
  const inQ = new Set(toks(q.q).map(stem));
  const inWrong = new Set(
    q.o
      .filter((_, i) => !ans.includes(i))
      .flatMap((o) => toks(o))
      .map(stem),
  );
  let t = toks(ansText)
    .map(stem)
    .filter((s) => !inQ.has(s));
  const distinct = t.filter((s) => !inWrong.has(s));
  if (distinct.length) t = distinct;
  const nums = ansText.match(/\d+(?:\.\d+)?/g) || [];
  return { stems: [...new Set(t)], nums: [...new Set(nums)], phrase: ansText.trim() };
}
function maskHTML(text, m) {
  let out = String(text);
  if (m.phrase.length > 3) out = out.replace(new RegExp(reEsc(m.phrase), "gi"), "\uE000");
  for (const s of m.stems) {
    out = out.replace(new RegExp("(?<![\\p{L}])" + reEsc(s) + "[\\p{L}\\-]*", "giu"), "\uE000");
  }
  for (const n of m.nums) {
    out = out.replace(new RegExp("(^|[^\\d.])" + reEsc(n) + "(?![\\d])", "g"), "$1\uE000");
  }
  out = out.replace(/\uE000(?:[\s\-\/]+\uE000)+/g, "\uE000");
  return esc(out).replace(/\uE000/g, '<span class="blank" aria-label="hidden word">?</span>');
}
function hidden(text, m) {
  return /\uE000|class="blank"/.test(maskHTML(text, m));
}

/* ---------------- deck + stats ---------------- */
const EMPTY = { id: "none", name: "", qs: [] };
function lists() {
  return S.decks;
}
function deck() {
  return lists().find((d) => d.id === S.deckId) || EMPTY;
}
function fallbackDeck() {
  const l = lists();
  S.deckId = l.length ? l[l.length - 1].id : null;
}
function stats() {
  return S.stats[S.deckId] || (S.stats[S.deckId] = {});
}
function fixes() {
  return S.fixes[S.deckId] || (S.fixes[S.deckId] = {});
}
function answerOf(i) {
  return fixes()[i] || deck().qs[i].a;
}
function topicList() {
  const t = [];
  for (const q of deck().qs) if (!t.includes(q.s)) t.push(q.s);
  return t;
}
function topicOn(t) {
  const m = S.topics[S.deckId];
  return !m || m[t] !== false;
}
function pool() {
  const out = [];
  deck().qs.forEach((q, i) => {
    if (topicOn(q.s)) out.push(i);
  });
  return out;
}
function capInterval(ms) {
  if (!S.exam) return ms;
  const left = new Date(S.exam + "T09:00").getTime() - Date.now();
  if (left <= 0) return Math.min(ms, DAY);
  return Math.min(ms, Math.max(DAY, left / 3)); // everything comes round again before the exam
}
function strength(st, now) {
  if (!st) return 0;
  const overdue = st.due && now > st.due + INTERVAL[Math.max(1, st.b)];
  const base = st.b >= SECURE ? 1 : (st.b / SECURE) * 0.8;
  return overdue ? base * 0.7 : base;
}

/* ---------------- the scheduler ----------------
   Tier 1: questions missed a few questions ago (relearning).
   Tier 2: questions whose review date has arrived (spaced repetition).
   Tier 3: new questions, introduced a few at a time, spread across topics.
   Tier 4: study ahead, weakest first.
   Within a tier we avoid repeating the same topic twice in a row (interleaving). */
function pick() {
  const p = pool();
  if (!p.length) return null;
  const st = stats(),
    now = Date.now();
  const gap = Math.min(4, Math.floor(p.length / 2));
  const avoid = new Set(recent.slice(-gap));
  const lastTopic = cur ? cur.q.s : null;
  const learning = p.filter((i) => st[i] && st[i].b < 2).length;
  const t1 = [],
    t2 = [],
    t3 = [],
    t4 = [];
  for (const i of p) {
    if (avoid.has(i)) continue;
    const s = st[i];
    if (!s) {
      t3.push(i);
      continue;
    }
    if (s.rt != null && turn >= s.rt) t1.push(i);
    else if (s.due <= now) t2.push(i);
    else t4.push(i);
  }
  const choose = (arr, w) => {
    if (!arr.length) return null;
    let cand = arr.filter((i) => deck().qs[i].s !== lastTopic);
    if (!cand.length) cand = arr;
    const ws = cand.map(w);
    const tot = ws.reduce((a, b) => a + b, 0);
    let r = rand() * tot;
    for (let k = 0; k < cand.length; k++) {
      r -= ws[k];
      if (r <= 0) return cand[k];
    }
    return cand[cand.length - 1];
  };
  let pickT1 = choose(t1, (i) => 1 + st[i].l);
  if (pickT1 != null) return pickT1;
  let pickT2 = choose(
    t2,
    (i) => 1 + (now - st[i].due) / DAY + st[i].l * 2 + (SECURE - Math.min(SECURE, st[i].b)),
  );
  if (pickT2 != null && (learning >= 8 || rand() < 0.7 || !t3.length)) return pickT2;
  if (t3.length && learning < 8) {
    const seenByTopic = {};
    p.forEach((i) => {
      const s = deck().qs[i].s;
      seenByTopic[s] = (seenByTopic[s] || 0) + (st[i] ? 1 : 0);
    });
    const r = choose(t3, (i) => 1 / (1 + (seenByTopic[deck().qs[i].s] || 0)));
    if (r != null) return r;
  }
  if (pickT2 != null) return pickT2;
  const r4 = choose(t4, (i) => Math.pow(7 - st[i].b, 2) + st[i].l * 3);
  if (r4 != null) return r4;
  return choose(t3.length ? t3 : p, () => 1);
}
function record(i, result) {
  // result: "knew" | "guessed" | "missed"
  const now = Date.now(),
    st = stats();
  const s = st[i] ? Object.assign({}, st[i]) : { b: 0, n: 0, c: 0, l: 0, due: 0 };
  s.n++;
  s.last = now;
  if (result === "missed") {
    s.l++;
    s.b = s.b >= 3 ? 1 : 0;
    s.rt = turn + 3 + Math.floor(rand() * 3);
    s.due = now + INTERVAL[1];
  } else {
    s.c++;
    s.rt = null;
    if (result === "knew") s.b = st[i] ? Math.min(6, s.b + 1) : 3;
    else s.b = Math.max(1, Math.min(s.b, 2));
    s.due = now + capInterval(INTERVAL[s.b] * (result === "guessed" ? 0.5 : 1));
  }
  st[i] = s;
  if (S.daily.date !== today()) S.daily = { date: today(), n: 0 };
  S.daily.n++;
  S.days ||= [];
  if (!S.days.includes(today())) {
    S.days.push(today());
    if (S.days.length > 400) S.days.shift();
  }
  S.dayN ||= {};
  S.dayN[today()] = (S.dayN[today()] || 0) + 1;
  const dk = Object.keys(S.dayN);
  if (dk.length > 400) {
    dk.sort((a, b) => a.localeCompare(b))
      .slice(0, dk.length - 400)
      .forEach((k) => delete S.dayN[k]);
  }
  save();
}

/* ---------------- library: passages + search ---------------- */
function allPassages() {
  const out = [];
  LIB.forEach((f) => f.passages.forEach((p, k) => out.push({ f, k, p })));
  return out;
}
let idfCache = null;
function idf() {
  if (idfCache) return idfCache;
  const ps = allPassages(),
    df = new Map();
  ps.forEach(({ p }) => {
    new Set(toks(p.t + " " + p.x).map(stem)).forEach((s) => df.set(s, (df.get(s) || 0) + 1));
  });
  idfCache = { n: ps.length, df };
  return idfCache;
}
function searchNotes(queryText, limit) {
  const ps = allPassages();
  if (!ps.length) return [];
  const { n, df } = idf();
  const qs = [...new Set(toks(queryText).map(stem))];
  const scored = ps
    .map((e) => {
      const tf = new Map();
      toks(e.p.t + " " + e.p.x).forEach((w) => {
        const s = stem(w);
        tf.set(s, (tf.get(s) || 0) + 1);
      });
      let sc = 0,
        hit = 0;
      for (const s of qs) {
        const f = tf.get(s);
        if (f) {
          hit++;
          sc += Math.log(1 + n / (df.get(s) || 1)) * (1 + Math.log(f));
        }
      }
      return { e, sc: hit >= 2 ? sc : 0 };
    })
    .filter((x) => x.sc > 0)
    .sort((a, b) => b.sc - a.sc);
  return scored.slice(0, limit || 1).map((x) => x.e);
}
function bestSentences(text, queryText, k) {
  const sents = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.split(" ").length >= 4);
  const qs = new Set(toks(queryText).map(stem));
  const sc = sents.map((s, i) => ({
    s,
    i,
    sc: toks(s)
      .map(stem)
      .filter((x) => qs.has(x)).length,
  }));
  const top = sc
    .filter((x) => x.sc > 0)
    .sort((a, b) => b.sc - a.sc)
    .slice(0, k)
    .sort((a, b) => a.i - b.i);
  return top.map((x) => x.s);
}

/* ---------------- the panorama ---------------- */
function factOf(q, i) {
  if (q.e) return q.e;
  if (q.q.includes("_____")) return q.q.replace("_____", q.o[(answerOf(i) || q.a)[0]]);
  return null;
}
const factIdx = {};
function deckFacts() {
  const d = deck();
  const key = d.id + ":" + d.qs.length;
  if (factIdx[key]) return factIdx[key];
  const items = d.qs.map((x, j) => {
    const f = factOf(x, j);
    return { j, s: x.s, q: x.q, f, st: f ? [...new Set(toks(x.q + " " + f).map(stem))] : [] };
  });
  if (d.id !== "ap")
    BANK.forEach((x) => {
      if (x.e)
        items.push({
          j: -1,
          s: "\u0000bank",
          q: x.q,
          f: x.e,
          st: [...new Set(toks(x.q + " " + x.e).map(stem))],
        });
    });
  const df = new Map();
  items.forEach((it) => it.st.forEach((s) => df.set(s, (df.get(s) || 0) + 1)));
  return (factIdx[key] = { items, df, n: items.length });
}
function relatedFacts(i, m, k) {
  const qs = deck().qs,
    q = qs[i],
    { items, df, n } = deckFacts();
  const mine = new Set(
    toks(
      (q.img ? "" : q.q) +
        " " +
        answerOf(i)
          .map((j) => q.o[j])
          .join(" "),
    ).map(stem),
  );
  const own = factOf(q, i);
  const w = (s) => Math.log(n / (df.get(s) || 1));
  const cand = [];
  for (const it of items) {
    if (it.j === i || !it.f || it.f === own || it.q.toLowerCase() === q.q.toLowerCase()) continue;
    let sc = 0,
      hits = 0;
    for (const s of it.st) {
      if (mine.has(s)) {
        sc += w(s);
        hits++;
      }
    }
    const same = it.s === q.s;
    if (!hits) continue;
    sc += same ? 1.5 : 0;
    if (sc < (same ? 3 : 5)) continue;
    cand.push({ f: it.f, sc: sc + rand() * 0.3, same });
  }
  cand.sort((a, b) => b.same - a.same || b.sc - a.sc);
  const out = [],
    seen = new Set();
  for (const c of cand) {
    if (seen.has(c.f)) continue;
    seen.add(c.f);
    out.push(c.f);
    if (out.length >= k) break;
  }
  return out;
}
function renderPanorama(level) {
  const q = cur.q,
    i = cur.i,
    ans = answerOf(i),
    m = answerStems(q, ans);
  const parts = [];
  parts.push(
    `<h3>${T(level === 1 ? "Not this one. Here's the bigger picture." : level === 2 ? "Still not it. Look closer." : "Nearly there.")}</h3>`,
  );
  // 1. from the student's own files
  const query = q.q + " " + ans.map((j) => q.o[j]).join(" ");
  let notes = [];
  if (q.src && LIB.length) {
    const f = LIB.find((x) => x.id === q.src.f);
    const p = f && f.passages[q.src.k];
    if (p) notes = [{ f, p }];
  }
  if (!notes.length) notes = searchNotes(query, 1);
  if (notes.length) {
    const { f, p } = notes[0];
    let sents = bestSentences(p.x, query, level === 1 ? 2 : 3);
    if (q.q.includes("_____")) {
      // a gap-fill made from this passage: show the sentences around it instead
      const all = p.x.split(/(?<=[.!?])\s+/);
      const key = q.q.split("_____")[0].trim().slice(0, 30);
      const at = all.findIndex((s) => key && s.includes(key));
      if (at >= 0)
        sents = all
          .slice(Math.max(0, at - 1), at + 2)
          .filter((s, k, arr) => !(level === 1 && s.includes(key)));
    }
    if (sents.length)
      parts.push(
        `<section><span class="lbl">${T("From your notes")}</span><p>${maskHTML(sents.join(" "), m)}</p><span class="src">${esc(f.name)}${p.t ? " · " + esc(p.t) : ""}</span></section>`,
      );
  }
  if (q.ctx) {
    const s = bestSentences(q.ctx, q.q, level === 1 ? 2 : 3);
    if (s.length)
      parts.push(
        `<section><span class="lbl">${T("Look back at the text")}</span><p>${maskHTML(s.join(" "), m)}</p></section>`,
      );
  }
  // 2. how it connects: related facts from the same topic
  const rel = relatedFacts(i, m, level === 1 ? 3 : 2);
  if (rel.length)
    parts.push(
      `<section><span class="lbl">${T("How it connects")}</span><ul>${rel.map((f) => `<li>${maskHTML(f, m)}</li>`).join("")}</ul></section>`,
    );
  // 3. a written hint (AI questions), then a closer look at this very fact
  if (q.h && level >= 1)
    parts.push(
      `<section><span class="lbl">${T("Think about it")}</span><p>${maskHTML(q.h, m)}</p></section>`,
    );
  const own = factOf(q, i);
  if (level >= 2 && own && !q.q.includes("_____"))
    parts.push(`<section><span class="lbl">${T("The key idea")}</span><p>${maskHTML(own, m)}</p></section>`);
  if (level >= 3) {
    const a = q.o[ans[0]].trim();
    parts.push(
      `<section><span class="lbl">${T("Last clue")}</span><p>${a.split(/\s+/).length > 1 ? T("The answer starts with “{l}” and is {n} words long.", { l: esc(a[0].toUpperCase()), n: a.split(/\s+/).length }) : T("The answer starts with “{l}” and is {n} letters long.", { l: esc(a[0].toUpperCase()), n: a.length })}</p></section>`,
    );
  }
  if (parts.length === 1)
    parts.push(
      `<p>${T("Re-read the question slowly and rule out the options that belong to a different system or process. Then choose again.")}</p>`,
    );
  if (!LIB.length && level === 1)
    parts.push(
      `<p class="src">${T("Tip: upload your lecture notes or slides and these hints will quote them directly.")}</p>`,
    );
  const box = $("pano");
  box.innerHTML = parts.join("");
  box.hidden = false;
}

/* ---------------- game feel: sound, confetti, XP ---------------- */
const SFX = (() => {
  let ctx = null,
    on = true;
  try {
    on = localStorage.getItem("thelearner.sound") !== "off";
  } catch {
    /* optional step: ignore and carry on */
  }
  function ac() {
    if (!ctx) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return null;
      ctx = new C();
    }
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }
  function tone(f, t0, dur, type, vol, slide) {
    const c = ac();
    if (!c) return;
    const now = c.currentTime + t0;
    const o = c.createOscillator(),
      g = c.createGain();
    o.type = type || "sine";
    o.frequency.setValueAtTime(f, now);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, now + dur);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(vol || 0.12, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    o.connect(g);
    g.connect(c.destination);
    o.start(now);
    o.stop(now + dur + 0.03);
  }
  const P = {
    tap: () => tone(880, 0, 0.045, "triangle", 0.05),
    correct: () => {
      tone(784, 0, 0.11, "triangle", 0.13);
      tone(1175, 0.085, 0.24, "triangle", 0.13);
    },
    found: () => {
      tone(659, 0, 0.1, "triangle", 0.11);
      tone(988, 0.08, 0.2, "triangle", 0.11);
    },
    wrong: () => {
      tone(240, 0, 0.2, "sine", 0.13, 150);
      tone(180, 0.06, 0.18, "triangle", 0.05, 120);
    },
    near: () => tone(520, 0, 0.14, "sine", 0.08, 600),
    combo: () => [523, 659, 784, 1047].forEach((f, k) => tone(f, k * 0.065, 0.15, "triangle", 0.1)),
    level: () =>
      [523, 659, 784, 1047, 1319, 1568].forEach((f, k) => tone(f, k * 0.08, 0.26, "square", 0.045)),
    done: () =>
      [392, 523, 659, 784, 659, 784, 1047].forEach((f, k) => tone(f, k * 0.11, 0.3, "triangle", 0.1)),
    swoosh: () => tone(300, 0, 0.12, "sine", 0.04, 900),
  };
  return {
    play(n) {
      if (on && P[n])
        try {
          P[n]();
        } catch {
          /* optional step: ignore and carry on */
        }
    },
    get on() {
      return on;
    },
    set(v) {
      on = v;
      try {
        localStorage.setItem("thelearner.sound", v ? "on" : "off");
      } catch {
        /* optional step: ignore and carry on */
      }
    },
  };
})();
function buzz(ms) {
  try {
    if (SFX.on && navigator.vibrate) navigator.vibrate(ms);
  } catch {
    /* optional step: ignore and carry on */
  }
}
const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
function confetti(n) {
  if (reduceMotion) return;
  const cv = $("fx"),
    g = cv.getContext("2d"),
    W = (cv.width = innerWidth * devicePixelRatio),
    H = (cv.height = innerHeight * devicePixelRatio);
  const cols = ["#6c47ff", "#ffb020", "#12a150", "#e5484d", "#2bb0ff", "#ff6ad5"],
    ps = [];
  for (let k = 0; k < (n || 110); k++)
    ps.push({
      x: W / 2 + (rand() - 0.5) * W * 0.3,
      y: H * 0.35,
      vx: (rand() - 0.5) * 16 * devicePixelRatio,
      vy: (-rand() * 16 - 6) * devicePixelRatio,
      r: (4 + rand() * 5) * devicePixelRatio,
      c: cols[k % cols.length],
      a: rand() * 6,
      va: (rand() - 0.5) * 0.4,
    });
  const t0 = performance.now();
  (function frame(t) {
    g.clearRect(0, 0, W, H);
    const age = (t - t0) / 1000;
    ps.forEach((p) => {
      p.vy += 0.55 * devicePixelRatio;
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= 0.99;
      p.a += p.va;
      g.save();
      g.translate(p.x, p.y);
      g.rotate(p.a);
      g.globalAlpha = Math.max(0, 1 - age / 2.2);
      g.fillStyle = p.c;
      g.fillRect(-p.r, -p.r / 2, p.r * 2, p.r);
      g.restore();
    });
    if (age < 2.2) requestAnimationFrame(frame);
    else g.clearRect(0, 0, W, H);
  })(t0);
}
function toast(msg) {
  const d = document.createElement("div");
  d.className = "toast";
  d.setAttribute("role", "status");
  d.textContent = msg;
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 1900);
}
function flyXP(n, el) {
  if (reduceMotion) return;
  const r = (
    el || document.querySelector(VIEW === "study" ? "#vStudy .pill.xp" : "#xpPill")
  ).getBoundingClientRect();
  const d = document.createElement("div");
  d.className = "flyxp";
  d.textContent = "+" + n + " XP";
  d.style.left = r.left + r.width / 2 - 30 + "px";
  d.style.top = r.top - 6 + "px";
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 1000);
}
function levelOf(x) {
  return Math.floor(Math.sqrt((x || 0) / 40)) + 1;
}
let combo = 0;
function gain(n, el) {
  const before = levelOf(S.xp);
  S.xp = (S.xp || 0) + n;
  S.sess.xp = (S.sess.xp || 0) + n;
  flyXP(n, el);
  renderXP();
  if (levelOf(S.xp) > before) {
    setTimeout(() => {
      SFX.play("level");
      toast(T("Level {n}!", { n: levelOf(S.xp) }));
      confetti(140);
    }, 350);
  }
}
function rollNumber(el, to) {
  const from = Number(el.dataset.v ?? to);
  el.dataset.v = to;
  if (from === to || REDUCED.matches) {
    el.textContent = to.toLocaleString();
    return;
  }
  const t0 = performance.now(),
    dur = 650;
  el.classList.remove("bump");
  el.getBoundingClientRect();
  el.classList.add("bump");
  const step = (now) => {
    const p = Math.min(1, (now - t0) / dur),
      e = 1 - Math.pow(1 - p, 3);
    el.textContent = Math.round(from + (to - from) * e).toLocaleString();
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function renderXP() {
  document.querySelectorAll(".xpN").forEach((e) => rollNumber(e, S.xp || 0));
  document.querySelectorAll(".lvN").forEach((e) => (e.textContent = levelOf(S.xp)));
  $("xpPill").title = T("Level {n}", { n: levelOf(S.xp) }) + " · " + T("{n} XP", { n: S.xp || 0 });
  $("combo").hidden = combo < 2;
  $("comboN").textContent = combo;
}
function bumpCombo() {
  combo++;
  renderXP();
  if (combo === 3 || combo === 5 || combo % 10 === 0) {
    setTimeout(() => {
      SFX.play("combo");
      toast(T("{n} in a row!", { n: combo }));
      if (combo >= 5) confetti(70);
    }, 250);
  }
}

/* ---------------- written answers ---------------- */
function normAns(s) {
  return String(s)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((w) => !/^(the|a|an|of|o|a|os|as|de|do|da)$/.test(w))
    .map((w) => (w.length > 3 ? w.replace(/(es|s)$/, "") : w))
    .join(" ");
}
function ansVariants(a) {
  const out = new Set([a]);
  const o = a.indexOf("("),
    c = a.indexOf(")", o + 1);
  if (o >= 0 && c > o + 1) {
    out.add((a.slice(0, o) + " " + a.slice(c + 1)).replace(/\s+/g, " ").trim());
    out.add(a.slice(o + 1, c).trim());
  }
  a.replace(/ or /gi, "/")
    .replace(/, ?e\.g\./gi, "/")
    .split("/")
    .forEach((x) => x.trim() && out.add(x.trim()));
  const g = a.toLowerCase().indexOf("e.g.");
  if (g >= 0) out.add(a.slice(g + 4).trim());
  return [...out].map(normAns).filter(Boolean);
}
function lev(a, b) {
  if (a === b) return 0;
  const m = a.length,
    n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
function tolerance(len) {
  return len <= 4 ? 0 : len <= 7 ? 1 : Math.floor(len * 0.2);
}
function gradeTyped(typed, q, ans) {
  const t = normAns(typed);
  if (!t) return { empty: true };
  let near = false;
  for (const j of ans)
    for (const v of ansVariants(q.o[j])) {
      const d = Math.min(lev(t, v), lev(t.replace(/ /g, ""), v.replace(/ /g, "")));
      if (d <= tolerance(v.length)) return { ok: true };
      if (d <= tolerance(v.length) + 2 && v.length > 4) near = true;
    }
  let other = -1;
  q.o.forEach((o, j) => {
    if (other < 0 && !ans.includes(j) && ansVariants(o).some((v) => lev(t, v) <= tolerance(v.length)))
      other = j;
  });
  return { ok: false, near: near && other < 0, other };
}
function typeable(q, i) {
  if (q.keep) return false; // past exams: always answer with the options
  const ans = answerOf(i);
  if (ans.length !== 1) return false;
  const a = q.o[ans[0]].trim();
  if (a.length > 42 || a.split(/\s+/).length > 5) return false;
  if (/(all|none|both) of the above|^(true|false)$/i.test(a)) return false;
  if (
    /following|which statement|which of these|true or false|incorrect|best describes|\bmost likely\b/i.test(
      q.q,
    ) ||
    /\b(NOT|EXCEPT)\b/.test(q.q)
  )
    return false;
  if (q.o.some((o) => o.length > 60)) return false;
  return true;
}
function wantTyped(q, i) {
  if (S.mode === "choice" || !typeable(q, i)) return false;
  if (S.mode === "type") return true;
  const st = stats()[i];
  return !!(st && st.b >= 2); // mix: type the ones you already recognise
}
const MODES = ["choice", "mix", "type", "flash"];
/* segmented controls: a pill slides under the chosen option */
function placeSegThumbs() {
  document.querySelectorAll(".seg").forEach((seg) => {
    let th = seg.querySelector(":scope > .segthumb");
    if (!th) {
      th = document.createElement("span");
      th.className = "segthumb";
      th.setAttribute("aria-hidden", "true");
      seg.prepend(th);
    }
    const on = seg.querySelector('button[aria-pressed="true"],button[aria-selected="true"]');
    if (!on || !on.offsetWidth) {
      th.style.opacity = "0";
      return;
    }
    seg.classList.add("hasthumb");
    th.style.width = on.offsetWidth + "px";
    th.style.height = on.offsetHeight + "px";
    th.style.transform = `translate(${on.offsetLeft}px,${on.offsetTop}px)`;
    th.style.opacity = "1";
  });
}
window.addEventListener("resize", () => requestAnimationFrame(placeSegThumbs));
function renderMode() {
  if (!MODES.includes(S.mode)) S.mode = "mix";
  document
    .querySelectorAll(".seg button[data-mode]")
    .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === S.mode)));
  placeSegThumbs();
  $("modeHint").textContent =
    S.mode === "flash"
      ? T("Think of the answer, flip the card, then say how well you knew it.")
      : T(
          S.mode === "mix"
            ? "You type the ones you already know; new ones are multiple choice."
            : S.mode === "type"
              ? "You type every answer that can be written."
              : "Pick from the options.",
        );
}
document.querySelectorAll(".seg button[data-mode]").forEach((b) =>
  b.addEventListener("click", () => {
    if (!MODES.includes(b.dataset.mode)) return;
    S.mode = b.dataset.mode;
    save();
    renderMode();
    SFX.play("tap");
    if (cur && cur.phase === "ask" && cur.tries === 0) next();
  }),
);
function paintSound() {
  $("soundOn").toggleAttribute("hidden", !SFX.on);
  $("soundOff").toggleAttribute("hidden", SFX.on);
  $("soundBtn").classList.toggle("muted", !SFX.on);
  $("soundBtn").setAttribute("aria-pressed", String(SFX.on));
  $("soundBtn").title = T(SFX.on ? "Sound on" : "Sound off");
}
$("soundBtn").addEventListener("click", () => {
  SFX.set(!SFX.on);
  paintSound();
  $("soundBtn").setAttribute("aria-label", T(SFX.on ? "Sound on" : "Sound off"));
  SFX.play("tap");
});
function checkTyped() {
  if (!cur || cur.phase !== "ask" || !cur.typed) return;
  const inp = $("typeIn"),
    ans = answerOf(cur.i),
    r = gradeTyped(inp.value, cur.q, ans);
  inp.classList.remove("bad", "good");
  inp.getBoundingClientRect();
  if (r.empty) {
    $("verdict").textContent = T("Type an answer first.");
    $("verdict").className = "verdict";
    inp.focus();
    return;
  }
  if (r.ok) {
    inp.classList.add("good");
    inp.disabled = true;
    $("typeCheck").disabled = true;
    $("typeShow").hidden = true;
    $("answerChip").textContent = T("Answer: {a}", { a: cur.q.o[ans[0]] });
    $("answerChip").hidden = false;
    correctFlow(true);
    return;
  }
  if (r.near && !cur.nearUsed) {
    cur.nearUsed = true;
    SFX.play("near");
    $("verdict").textContent = T("So close. Check the spelling and try again.");
    $("verdict").className = "verdict";
    inp.focus();
    inp.select();
    return;
  }
  inp.classList.add("bad");
  wrongFlow(r.other >= 0 ? r.other : null);
  $("typeShow").hidden = false;
  inp.focus();
  inp.select();
}
$("typeCheck").addEventListener("click", checkTyped);
$("typeIn").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    if (cur && cur.phase === "ask") checkTyped();
    else if (!$("nextBtn").hidden) next();
    else if (!$("knewBtn").hidden) rate("knew");
  }
});
$("typeShow").addEventListener("click", () => {
  if (!cur) return;
  cur.typed = false;
  cur.usedChoices = true;
  $("typeBox").hidden = true;
  $("opts").hidden = false;
  paintOpts(false);
  SFX.play("swoosh");
  const b = document.querySelector(".opt:not(:disabled)");
  if (b) b.focus({ preventScroll: true });
});

function parseMCQ(text) {
  const ROM = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii"];
  const MARKS = /\(?\b\d+ ?(%|marks?|pts?|points?)\)?$/i;
  const lines = String(text)
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l && !/^\d{1,3}$/.test(l));
  for (let k = 0; k < lines.length - 1; k++) {
    // numerals split across lines: "i" / "v" / "brain" -> "iv brain"
    if (
      /^[ivx]{1,3}$/i.test(lines[k]) &&
      /^[ivx]{1,3}$/i.test(lines[k + 1]) &&
      ROM.includes((lines[k] + lines[k + 1]).toLowerCase())
    ) {
      lines[k] += lines[k + 1];
      lines.splice(k + 1, 1);
    }
    if (
      /^([ivx]{1,4}|[a-h])[\.\):]?$/i.test(lines[k]) &&
      lines[k + 1] &&
      !/^([ivx]{1,4}|[a-h])[\.\):]?\s/i.test(lines[k + 1])
    ) {
      lines[k] += " " + lines[k + 1];
      lines.splice(k + 1, 1);
    }
  }
  const optOf = (l) => {
    const sp = l.match(/^([ivx])\s([ivx]{1,2})\s(?=\S)/i);
    if (sp && ROM.includes((sp[1] + sp[2]).toLowerCase())) l = sp[1] + sp[2] + " " + l.slice(sp[0].length);
    const m = l.match(/^\(?([ivx]{1,4}|[a-h])[\.\):]?\s+(\S.*)$/i);
    if (!m) return null;
    const lab = m[1].toLowerCase();
    let k = ROM.indexOf(lab),
      kind = "r";
    if (/^[a-h]$/.test(lab) && (k < 0 || /^[a-h][\.\):]/i.test(l) || lab !== "i")) {
      k = lab.charCodeAt(0) - 97;
      kind = "l";
    }
    if (k < 0) return null;
    let body = m[2].trim(),
      mark = false;
    if (/^\*|\*$|\(correct\)$|✓$/i.test(body)) {
      mark = true;
      body = stripMark(body.replace(/^\*\s*/, ""));
    }
    return { k, kind, body, mark };
  };
  const out = [];
  let topic = "General",
    pending = [],
    opts = null,
    kind = null,
    answer = null;
  const flush = () => {
    if (opts && opts.length >= 2 && pending.length) {
      let q = pending.join(" ").trim().replace(MARKS, "").trim();
      let a = opts.map((o, i) => (o.mark ? i : -1)).filter((i) => i >= 0);
      if (!a.length && answer != null) {
        const s = answer.trim().toLowerCase();
        let k = ROM.indexOf(s);
        if (k < 0 && /^[a-h]$/.test(s)) k = s.charCodeAt(0) - 97;
        if (k < 0) k = opts.findIndex((o) => o.body.toLowerCase() === s);
        if (k >= 0 && k < opts.length) a = [k];
      }
      if (q.length > 8)
        out.push({ s: topic, q, o: opts.map((o) => o.body.trim()), a, ...(a.length ? {} : { nokey: 1 }) });
      pending = [];
    }
    opts = null;
    kind = null;
    answer = null;
  };
  for (const l of lines) {
    const am = l.match(/^(?:answer|ans|correct answer|resposta) ?[:=\-] ?(\S.*)$/i);
    if (am && opts) {
      answer = am[1];
      continue;
    }
    const o = optOf(l);
    if (
      o &&
      (opts
        ? o.k === opts.length && (o.kind === kind || (kind === "r" && o.body))
        : o.k === 0 && pending.length)
    ) {
      if (!opts) {
        opts = [];
        kind = o.kind;
      }
      opts.push(o);
      continue;
    }
    if (opts) {
      if (/^[a-z(]/.test(l) && opts.length && !/[?:]$/.test(l)) {
        opts[opts.length - 1].body += " " + l;
        continue;
      }
      flush();
    }
    // heading: short line without question-like ending, before a question
    const words = l.split(" ").length;
    if (!pending.length && words <= 5 && !/[?.:%]$/.test(l) && !MARKS.test(l)) {
      topic = l.replace(/^#+\s*/, "");
      continue;
    }
    if (
      pending.length &&
      words <= 5 &&
      !/[?.:%]$/.test(l) &&
      pending.every((p) => p.split(" ").length <= 5 && !/[?.:%]$/.test(p))
    ) {
      topic = l;
      pending = [];
      continue;
    }
    pending.push(l);
  }
  flush();
  return out;
}

/* ---------------- past exams (concursos): paper + answer key ---------------- */
const PV_OPT = /^\(?([A-Ea-e]) ?[\).\-–:] ?(.*)$/;
const PV_START = [
  /^(?:QUEST[ÃA]O|Quest[ãa]o|QUEST[ÕO]ES|Q\.) ?(\d{1,3})\b[ .:\-–)]{0,4}(.*)$/,
  /^(\d{1,3}) ?[.)\-–:] ?(.*)$/,
  /^(\d{1,3})\s+([A-ZÀ-Ú"“(].*)$/,
  /^(\d{1,3})$/,
];
const PV_MARK =
  /^(texto|leia|considere|considerando|com base|julgue|para responder|aten[çc][ãa]o|instru[çc]|observe|analise|responda|as quest[õo]es|os itens|a seguir|o texto|no texto)/i;
const PV_SKIPHEAD =
  /^(TEXTO|RASCUNHO|FOLHA|ESPA[ÇC]O|BOA PROVA|LEIA|ATEN[ÇC][ÃA]O|INSTRU|CADERNO|CARGO|TIPO|PROVA|GABARITO|P[ÁA]GINA|PAG|VERS[ÃA]O|N[ÍI]VEL|C[ÓO]DIGO|EDITAL|CONCURSO|MINIST|SECRETARIA|PREFEITURA|GOVERNO|UNIVERSIDADE|DATA|NOME|ASSINATURA|INSCRI)/;

const PV_SUBJ =
  /^(prova (de )?)?(l[íi]ngua portuguesa|portugu[êe]s|l[íi]ngua inglesa|ingl[êe]s|espanhol|matem[áa]tica( financeira)?|racioc[íi]nio l[óo]gico( e matem[áa]tico| quantitativo)?|conhecimentos (espec[íi]ficos|gerais|b[áa]sicos|pedag[óo]gicos|complementares|regionais|locais)|no[çc][õo]es de [\p{L} ]+|inform[áa]tica|legisla[çc][ãa]o[\p{L} ]*|atualidades|realidade [\p{L} ]+|direito [\p{L} ]+|hist[óo]ria( do brasil)?|geografia|ci[êe]ncias|did[áa]tica|fundamentos da educa[çc][ãa]o|pol[íi]ticas p[úu]blicas[\p{L} ]*|estat[íi]stica|contabilidade[\p{L} ]*|administra[çc][ãa]o[\p{L} ]*|[ée]tica[\p{L} ]*)$/iu;
function pvHeading(l) {
  if (l.length < 60 && PV_SUBJ.test(trimEndChars(l, " :–-"))) return true;
  if (l.length > 70 || l.length < 4) return false;
  if (/[.;,]$/.test(l)) return false;
  if (/[a-zà-ú]/.test(l) || !/[A-ZÀ-Ú]{3}/.test(l)) return false;
  if (PV_OPT.test(l) || /^\d/.test(l)) return false;
  return true;
}
function pvTitle(s) {
  s = s.trim();
  return /[a-zà-ú]/.test(s)
    ? s.charAt(0).toUpperCase() + s.slice(1)
    : s
        .toLowerCase()
        .replace(/(^|\s)(\p{L})/gu, (m, a, b) => a + b.toUpperCase())
        .replace(/\b(De|Da|Do|Das|Dos|E|Em|Para|A|O)\b/g, (w) => w.toLowerCase())
        .replace(/^./, (c) => c.toUpperCase());
}
function pvJoin(lines) {
  let out = "";
  for (const l of lines) {
    if (!out) {
      out = l;
      continue;
    }
    const last = out.slice(out.lastIndexOf("\n") + 1);
    const brk =
      (/[.:;?!]["”)]?$/.test(out) || (last.length < 50 && !/[,;]$/.test(last))) &&
      /^([A-ZÀ-Ú"“(]|[IVX]+\s*[.\-–)]|\d+\s*[.)])/.test(l);
    out += (brk ? "\n" : " ") + l;
  }
  return out.trim();
}
function pvLines(text) {
  // pages are separated by \f when the text comes from a PDF
  const pages = String(text)
    .split(/\f/)
    .map((p) =>
      p
        .split(/\n/)
        .map((l) => l.replace(/\s+/g, " ").trim())
        .filter(Boolean),
    );
  const key = (l) => l.replace(/\d+/g, "#").toLowerCase();
  const isStart = (l) =>
    PV_START.slice(0, 3).some((r) => r.test(l)) ||
    PV_OPT.test(l) ||
    /^(certo|errado)$/i.test(l) ||
    /^\d{1,3}$/.test(l);
  // running headers and footers: the same line on many pages
  const onPages = new Map();
  pages.forEach((p) => new Set(p.map(key)).forEach((k) => onPages.set(k, (onPages.get(k) || 0) + 1)));
  const many = pages.length >= 3 ? Math.max(3, Math.ceil(pages.length * 0.4)) : 99;
  const cnt = new Map();
  pages.flat().forEach((l) => cnt.set(key(l), (cnt.get(key(l)) || 0) + 1));
  let lines = pages
    .flat()
    .filter(
      (l) =>
        isStart(l) ||
        !(onPages.get(key(l)) >= many || (l.length < 100 && cnt.get(key(l)) >= 3 && pages.length < 3)),
    );
  // split options written on one line: "(A) 10 (B) 20 (C) 30"
  lines = lines.flatMap((l) =>
    l.startsWith("(A) ") && l.includes(" (B) ") ? l.replace(/ \(([B-E])\) /g, "\n($1) ").split("\n") : [l],
  );
  return lines;
}
function pvSplitKey(lines) {
  // an answer key printed at the end of the paper
  for (let k = Math.floor(lines.length * 0.4); k < lines.length; k++) {
    if (/^(GABARITO|Gabarito)\b/.test(lines[k]))
      return { paper: lines.slice(0, k), key: lines.slice(k).join("\n") };
  }
  return { paper: lines, key: "" };
}
function parseProva(text) {
  const sp = pvSplitKey(pvLines(text)),
    L = sp.paper;
  // question starts: the longest run of numbers that go up by one
  const chainOf = (rules) => {
    const cand = [];
    L.forEach((l, idx) => {
      for (const r of rules) {
        const m = l.match(r);
        if (m) {
          const n = +m[1];
          if (n > 0 && n <= 300) cand.push({ idx, n, rest: (m[2] || "").trim() });
          break;
        }
      }
    });
    const best = new Map();
    let top = null;
    cand.forEach((c) => {
      const p = best.get(c.n - 1);
      c.len = (p ? p.len : 0) + 1;
      c.prev = p || null;
      const b = best.get(c.n);
      if (!b || c.len > b.len) best.set(c.n, c);
      if (!top || c.len > top.len) top = c;
    });
    const ch = [];
    for (let c = top; c; c = c.prev) ch.unshift(c);
    return ch;
  };
  let chain = chainOf(PV_START.slice(0, 2)); // "Questão 1", "1.", "1)", "1 -"
  if (chain.length < 3) chain = chainOf(PV_START); // also "1 Texto" and a number alone
  if (chain.length < 3) return { qs: [], key: sp.key };
  const inChain = new Set(chain.map((c) => c.idx));
  const strayNum = (idx) => /^\d{1,3}$/.test(L[idx]) && !inChain.has(idx); // page numbers
  let topic = "",
    ctx = null,
    ctxLeft = 0;
  const takeTail = (tl) => {
    const body = [];
    for (const l of tl) {
      if (pvHeading(l)) {
        if (!PV_SKIPHEAD.test(l) && l.split(/\s+/).length <= 8) {
          topic = pvTitle(trimEndChars(l.replace(/^prova (de )?/i, ""), " -–:"));
          ctx = null;
          ctxLeft = 0;
        }
        continue;
      }
      body.push(l);
    }
    const t = pvJoin(body);
    if (t.length >= 60) {
      ctx = t;
      ctxLeft = 20;
      const r = t.match(/(?:quest[õo]es|itens)\s+(?:de\s+)?(\d{1,3})\s+(?:a|à|até|e)\s+(\d{1,3})/i);
      if (r) ctxLeft = Math.max(1, +r[2] - +r[1] + 1);
    }
  };
  // before question 1: subject heading and maybe a text
  const pre = L.slice(0, chain[0].idx).filter((_, k) => !strayNum(k));
  let lastHead = -1;
  pre.forEach((l, k) => {
    if (pvHeading(l) && !PV_SKIPHEAD.test(l)) lastHead = k;
  });
  if (lastHead >= 0) {
    topic = pvTitle(pre[lastHead].replace(/^prova (de )?/i, ""));
    const after = pre.slice(lastHead + 1);
    const t = pvJoin(after);
    if (t.length >= 150 && t.length <= 8000 && after.some((l) => PV_MARK.test(l) || t.length > 300))
      takeTail(after);
  }
  const qs = [];
  chain.forEach((c, k) => {
    const end = k + 1 < chain.length ? chain[k + 1].idx : L.length;
    const block = [c.rest, ...L.slice(c.idx + 1, end).filter((_, j) => !strayNum(c.idx + 1 + j))].filter(
      Boolean,
    );
    // multiple choice if the lines contain A), B) in order
    let want = 0;
    for (const l of block) {
      const m = l.match(PV_OPT);
      if (m && m[1].toUpperCase().charCodeAt(0) - 65 === want) want++;
    }
    const ae = want >= 2;
    const stem = [],
      opts = [],
      tail = [];
    let mode = "stem";
    block.forEach((l, j) => {
      if (mode !== "tail" && ae) {
        const m = l.match(PV_OPT);
        if (m && m[1].toUpperCase().charCodeAt(0) - 65 === opts.length && opts.length < want) {
          opts.push([m[2]]);
          mode = "opt";
          return;
        }
      }
      if (mode !== "tail") {
        const prevEnds = j > 0 && /[.?!:"”)]$/.test(block[j - 1]);
        const markStart =
          PV_MARK.test(l) && prevEnds && (ae ? mode === "opt" && opts.length >= want : stem.length > 0);
        if ((pvHeading(l) && j > 0) || markStart) mode = "tail";
      }
      if (mode === "stem") stem.push(l);
      else if (mode === "opt") opts[opts.length - 1].push(l);
      else tail.push(l);
    });
    const q = { n: c.n, s: topic, q: pvJoin(stem), keep: 1 };
    if (ae)
      q.o = opts.map((o) =>
        pvJoin(o)
          .split("\n")
          .map((x) => x.trim())
          .join(" "),
      );
    else {
      q.o = ["Certo", "Errado"];
      q.ce = 1;
    }
    if (ctx && ctxLeft > 0) {
      q.ctx = ctx;
      ctxLeft--;
    }
    if (q.q && q.o.every((o) => o)) qs.push(q);
    if (tail.length) takeTail(tail);
  });
  return { qs, key: sp.key };
}
function parseGabarito(text) {
  const U = String(text || "")
    .toUpperCase()
    .replace(/[–—]/g, "-");
  const ANS = /^(ANULADA|ANULADO|NULA|CERTO|ERRADO|[A-EX*#])$/;
  const norm = (v) => (/^(ANUL|NULA|X|\*|#)/.test(v) ? "X" : v === "CERTO" ? "C" : v === "ERRADO" ? "E" : v);
  const map = new Map();
  let multi = false;
  const put = (n, v) => {
    if (map.has(n)) {
      if (map.get(n) !== v) multi = true;
      return;
    }
    map.set(n, v);
  };
  const lines = U.split(/\n/)
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter(Boolean),
    used = new Set();
  // table layout: a row of numbers, then a row of answers
  for (let k = 0; k < lines.length - 1; k++) {
    const nums = lines[k].split(/\s+/).filter((x) => /^\d{1,3}$/.test(x));
    const raw = lines[k + 1].split(/\s+/);
    let s = 0;
    while (s < raw.length && !ANS.test(raw[s])) s++;
    const ans = raw.slice(s);
    if (
      nums.length >= 3 &&
      ans.length === nums.length &&
      ans.every((x) => ANS.test(x)) &&
      lines[k].split(/\s+/).filter((x) => /^\d/.test(x)).length === nums.length
    ) {
      nums.forEach((x, j) => put(+x, norm(ans[j])));
      used.add(k);
      used.add(k + 1);
      k++;
    }
  }
  const re = /(?<![\d,.\/])(\d{1,3}) ?[-.:)=]? ?(ANULADA|ANULADO|NULA|CERTO|ERRADO|[A-EX*#])(?![A-ZÀ-Ú0-9])/g;
  lines.forEach((l, k) => {
    if (used.has(k)) return;
    if (/^\d{1,3} ?[-.:)]? ?(?:[A-EX*] )+[A-EX*]$/.test(l)) multi = true;
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(l))) put(+m[1], norm(m[2]));
  });
  return { map, multi };
}
const PV_SEC =
  /^(CARGOS?|FUN[ÇC][ÃA]O|EMPREGO|ESPECIALIDADE|[ÁA]REA|PERFIL|TIPO|CADERNO|PROVA|N[ÍI]VEL|C[ÓO]DIGO)\b ?[:\-–]? ?(.*)$/i;
function gabSections(text) {
  const lines = String(text || "")
      .split(/\n/)
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter(Boolean),
    secs = [];
  let cur = null;
  lines.forEach((l) => {
    const m = l.match(PV_SEC);
    if (m && /[A-Za-zÀ-ú]{3}/.test(m[2] || l) && !/^[\d\s]+$/.test(m[2] || "")) {
      cur = { name: l.replace(/\s+/g, " "), body: [], open: true };
      secs.push(cur);
      return;
    }
    if (cur && cur.open && !/\d/.test(l) && /[A-ZÀ-Ú]{3}/.test(l) && !/[a-zà-ú]/.test(l)) {
      cur.name += " " + l;
      return;
    } // title on two lines
    if (cur) {
      cur.open = false;
      cur.body.push(l);
    }
  });
  return secs
    .map((s) => ({
      name: s.name.replace(/^(CARGOS?|FUN[ÇC][ÃA]O|EMPREGO)\s*[:\-–]\s*/i, ""),
      map: parseGabarito(s.body.join("\n")).map,
    }))
    .filter((s) => s.map.size >= 3);
}
function pvNorm(s) {
  return String(s)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}
function bestSection(secs, paperText, nq) {
  const head = pvNorm(String(paperText).slice(0, 6000));
  let best = -1,
    bi = 0;
  secs.forEach((s, k) => {
    const toks = [...new Set(pvNorm(s.name).match(/[a-z0-9º]{3,}/g) || [])].filter(
      (w) => !["prof", "cargo", "para", "das", "dos", "nas", "nos"].includes(w),
    );
    const hit = toks.filter((w) => head.includes(w)).length,
      frac = toks.length ? hit / toks.length : 0;
    const nums = [...s.map.keys()],
      fits = nums.length && Math.max(...nums) === nq ? 1 : 0;
    const sc = frac * 2 + fits * 1.5 + hit * 0.01;
    if (sc > best) {
      best = sc;
      bi = k;
    }
  });
  return bi;
}
function applyGabarito(qs, gab) {
  let keyed = 0,
    voided = 0,
    missing = 0;
  const out = [];
  qs.forEach((q) => {
    const v = gab.map.get(q.n);
    if (v === "X") {
      voided++;
      return;
    }
    let a = [];
    if (v) {
      if (q.ce) {
        if (v === "C") a = [0];
        else if (v === "E") a = [1];
      } else {
        const j = v.charCodeAt(0) - 65;
        if (j >= 0 && j < q.o.length) a = [j];
      }
    }
    if (a.length) keyed++;
    else missing++;
    out.push(Object.assign({}, q, { a, nokey: a.length ? undefined : 1 }));
  });
  return { qs: out, keyed, voided, missing };
}

/* ---------------- app navigation ---------------- */
const VIEWS = {
  auth: "vAuth",
  home: "vHome",
  sets: "vSets",
  set: "vSet",
  study: "vStudy",
  done: "breakCard",
  exam: "examCard",
  progress: "vProgress",
};
let VIEW = "home";
const REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)");
const VIEW_ORDER = { auth: -1, home: 0, sets: 1, set: 2, study: 3, done: 3, exam: 3, progress: 4 };
if (document.startViewTransition) document.documentElement.classList.add("vt");
const FULL_VIEWS = new Set(["study", "done", "exam", "auth"]);
function viewSwap(v, opts) {
  // to or from a full-screen view: a page transition, with the bars sliding away or back
  const root = document.documentElement,
    step = Math.sign((VIEW_ORDER[v] ?? 0) - (VIEW_ORDER[VIEW] ?? 0));
  root.dataset.dir = ["back", "", "fwd"][step + 1];
  const full = FULL_VIEWS.has(v),
    wasFull = document.body.classList.contains("in-study");
  if (full !== wasFull) root.dataset.chrome = full ? "hide" : "show";
  const vt = document.startViewTransition(() => goNow(v, opts));
  vt.ready.catch(noop);
  vt.updateCallbackDone.catch(noop);
  vt.finished.catch(noop).finally(() => {
    delete root.dataset.dir;
    delete root.dataset.chrome;
  });
}
function canAnimate(v, opts) {
  return v !== VIEW && !REDUCED.matches && !(opts && opts.instant) && document.visibilityState === "visible";
}
function go(v, opts) {
  if (!VIEWS[v]) v = "home";
  if ((v === "study" || v === "set") && !deck().qs.length) v = lists().length ? "sets" : "home";
  const animate = canAnimate(v, opts);
  if (animate && !FULL_VIEWS.has(v) && !FULL_VIEWS.has(VIEW)) {
    liveSwap(v, opts);
    return;
  }
  NAV_ID++;
  if (LEAVING) {
    LEAVING.cancel();
    LEAVING = null;
  }
  if (animate && document.startViewTransition) {
    viewSwap(v, opts);
    return;
  }
  goNow(v, opts);
}
/* light / dark / follow the device */
const DARK_MQ = window.matchMedia("(prefers-color-scheme: dark)");
function themeMode() {
  return document.documentElement.dataset.theme || "auto";
}
function themeLabel(m) {
  if (m === "dark") return T("Theme: dark");
  if (m === "light") return T("Theme: light");
  return T("Theme: follows your device");
}
function paintTheme() {
  const m = themeMode(),
    dark = m === "dark" || (m === "auto" && DARK_MQ.matches);
  const meta = $("themeColor");
  if (meta) meta.content = dark ? "#120f26" : "#f4f2ff";
  $("themeBtn").setAttribute("aria-label", themeLabel(m));
}
function setTheme(mode, x, y) {
  const root = document.documentElement;
  const apply = () => {
    if (mode === "auto") delete root.dataset.theme;
    else root.dataset.theme = mode;
    try {
      if (mode === "auto") localStorage.removeItem("thelearner.theme");
      else localStorage.setItem("thelearner.theme", mode);
    } catch {
      /* storage may be blocked */
    }
    paintTheme();
  };
  if (!document.startViewTransition || REDUCED.matches) {
    apply();
    return;
  }
  root.classList.add("vt-theme");
  const vt = document.startViewTransition(apply);
  vt.updateCallbackDone.catch(noop);
  vt.ready
    .then(() => {
      const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
        { duration: 700, easing: "cubic-bezier(.22,1,.36,1)", pseudoElement: "::view-transition-new(root)" },
      );
    })
    .catch(noop);
  vt.finished.catch(noop).finally(() => root.classList.remove("vt-theme"));
}
$("themeBtn").addEventListener("click", (e) => {
  const order = ["auto", "light", "dark"],
    nextMode = order[(order.indexOf(themeMode()) + 1) % 3];
  const b = $("themeBtn").getBoundingClientRect();
  setTheme(nextMode, e.clientX || b.left + b.width / 2, e.clientY || b.top + b.height / 2);
  SFX.play("tap");
  buzz(8);
  toast(themeLabel(nextMode));
});
DARK_MQ.addEventListener("change", paintTheme);
function placeTabPill() {
  const pill = $("tabPill"),
    nav = $("tabs");
  if (!pill || !nav) return;
  const cur = nav.querySelector('.tab[aria-current="page"]');
  nav.classList.add("haspill");
  if (!cur) {
    pill.style.opacity = "0";
    return;
  }
  const a = nav.getBoundingClientRect(),
    b = cur.getBoundingClientRect();
  pill.style.width = b.width + "px";
  pill.style.height = b.height + "px";
  pill.style.transform = `translate(${b.left - a.left}px,${b.top - a.top}px)`;
  pill.style.opacity = "1";
}
window.addEventListener("resize", () =>
  requestAnimationFrame(() => {
    placeTabPill();
    placeLangThumb();
  }),
);
function markTab(v) {
  const tabFor = v === "set" ? "sets" : v === "done" || v === "exam" ? "study" : v;
  document.querySelectorAll(".tab").forEach((a) => {
    if (a.dataset.view === tabFor) {
      if (!a.hasAttribute("aria-current") && !REDUCED.matches) {
        a.classList.remove("sym");
        a.getBoundingClientRect();
        a.classList.add("sym");
        setTimeout(() => a.classList.remove("sym"), 750);
      }
      a.setAttribute("aria-current", "page");
    } else a.removeAttribute("aria-current");
  });
}
/* Page changes animate the cards themselves, not a picture of the page, so the frosted glass stays live.
   Opacity is only put on glass elements (or on blocks with no glass inside): a fading parent would cut
   the glass off from the colours behind it. */
const GLASSY = ".card,.setcard,.continue,.opt,.flashcard,.links,select,textarea,input";
function motionTargets(el) {
  if (el.hidden) return [];
  if (el.matches(GLASSY) || !el.querySelector(GLASSY)) return [el];
  return [...el.children].flatMap(motionTargets);
}
let EASE_SPRING = null;
function springEase() {
  if (EASE_SPRING) return EASE_SPRING;
  const v = getComputedStyle(document.documentElement).getPropertyValue("--spring-soft").trim();
  EASE_SPRING = v && CSS.supports("transition-timing-function", v) ? v : "cubic-bezier(.22,1,.36,1)";
  return EASE_SPRING;
}
function viewEnter(el, dir) {
  [...el.children].forEach((ch, k) => {
    motionTargets(ch).forEach((tg, j) => {
      try {
        tg.animate(
          [
            { opacity: 0, transform: `translate(${dir * 34}px,${dir ? 6 : 16}px) scale(.985)` },
            { opacity: 1, transform: "none" },
          ],
          {
            duration: 620,
            delay: Math.min(k, 6) * 38 + Math.min(j, 8) * 26,
            easing: springEase(),
            fill: "backwards",
          },
        );
      } catch {
        /* very old browsers: no animation */
      }
    });
  });
}
function viewLeave(el, dir) {
  const anims = [];
  [...el.children].forEach((ch) =>
    motionTargets(ch).forEach((tg) => {
      try {
        anims.push(
          tg.animate(
            [
              { opacity: 1, transform: "none" },
              { opacity: 0, transform: `translate(${-dir * 26}px,${dir ? 0 : -6}px) scale(.985)` },
            ],
            { duration: 170, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" },
          ),
        );
      } catch {
        /* no animation */
      }
    }),
  );
  return {
    done: Promise.all(anims.map((a) => a.finished.catch(noop))),
    cancel: () => anims.forEach((a) => a.cancel()),
  };
}
let NAV_ID = 0,
  LEAVING = null;
function liveSwap(v, opts) {
  const id = ++NAV_ID,
    from = VIEW_ORDER[VIEW] ?? 0,
    to = VIEW_ORDER[v] ?? 0;
  const dir = Math.sign(to - from);
  markTab(v);
  requestAnimationFrame(placeTabPill);
  const oldEl = $(VIEWS[VIEW]);
  if (!LEAVING || LEAVING.el !== oldEl) LEAVING = Object.assign(viewLeave(oldEl, dir), { el: oldEl }); // quick double taps reuse the fade already running
  const out = LEAVING;
  out.done.then(() => {
    if (id !== NAV_ID) return;
    LEAVING = null;
    out.cancel();
    goNow(v, Object.assign({}, opts, { dir }));
  });
}
function goNow(v, opts) {
  if ((v === "study" || v === "set") && !deck().qs.length) v = lists().length ? "sets" : "home";
  VIEW = v;
  Object.entries(VIEWS).forEach(([k, id]) => {
    $(id).hidden = k !== v;
  });
  document.body.classList.toggle("in-study", FULL_VIEWS.has(v));
  markTab(v);
  const el = $(VIEWS[v]);
  if (el && !REDUCED.matches) {
    el.classList.add("entering");
    clearTimeout(el._ent);
    el._ent = setTimeout(() => el.classList.remove("entering"), 1000);
    viewEnter(el, (opts && opts.dir) || 0);
  }
  requestAnimationFrame(() => {
    placeTabPill();
    placeSegThumbs();
    placeLangThumb();
  });
  if (["home", "sets", "set", "progress"].includes(v)) {
    try {
      history.replaceState(null, "", "#" + v);
    } catch {
      /* optional step: ignore and carry on */
    }
  }
  if (!(opts && opts.keepScroll)) window.scrollTo(0, 0);
}
function startStudy() {
  if (!deck().qs.length) {
    go(lists().length ? "sets" : "home");
    return;
  }
  if (S.sess.n >= SESSION_LEN) {
    S.sess = { num: S.sess.num + 1, n: 0, first: 0, found: 0, topics: {}, xp: 0 };
    combo = 0;
    save();
  }
  go("study");
  SFX.play("swoosh");
  if (!cur || cur.phase === "done") next();
  else renderSess();
}
document.querySelectorAll(".tab").forEach((a) =>
  a.addEventListener("click", (e) => {
    e.preventDefault();
    SFX.play("tap");
    if (a.dataset.view === "study") startStudy();
    else go(a.dataset.view);
  }),
);
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-go]");
  if (b) {
    SFX.play("tap");
    go(b.dataset.go);
  }
});
$("closeStudy").addEventListener("click", () => {
  SFX.play("tap");
  go("set");
});
$("homeStart").addEventListener("click", startStudy);
$("startBtn").addEventListener("click", startStudy);
function afterNewSet() {
  renderAll();
  go("set");
  toast(T("Your set is ready!"));
  confetti(90);
  SFX.play("level");
}

/* mascot: an original character for TheLearner */
function mascotSVG(mood) {
  const mouth =
    mood === "cheer"
      ? '<path d="M78 112 Q100 140 122 112 Z" fill="#3a1d6e"/><path d="M90 122 Q100 132 110 122" fill="#ff8fa3"/>'
      : mood === "wave"
        ? '<path d="M84 114 Q100 128 116 114" stroke="#3a1d6e" stroke-width="6" fill="none" stroke-linecap="round"/>'
        : '<path d="M86 114 Q100 126 114 114" stroke="#3a1d6e" stroke-width="6" fill="none" stroke-linecap="round"/>';
  const arms =
    mood === "cheer"
      ? '<path d="M44 108 Q24 84 30 64" stroke="#5a36e8" stroke-width="12" fill="none" stroke-linecap="round"/><path d="M156 108 Q176 84 170 64" stroke="#5a36e8" stroke-width="12" fill="none" stroke-linecap="round"/>'
      : mood === "wave"
        ? '<path d="M44 118 Q30 126 34 140" stroke="#5a36e8" stroke-width="12" fill="none" stroke-linecap="round"/><path d="M156 110 Q178 92 172 70" stroke="#5a36e8" stroke-width="12" fill="none" stroke-linecap="round"/>'
        : '<path d="M44 118 Q30 126 34 140" stroke="#5a36e8" stroke-width="12" fill="none" stroke-linecap="round"/><path d="M156 118 Q170 126 166 140" stroke="#5a36e8" stroke-width="12" fill="none" stroke-linecap="round"/>';
  return `<svg viewBox="0 0 200 200" aria-hidden="true"><ellipse cx="100" cy="186" rx="52" ry="8" fill="rgba(40,20,90,.15)"/><g class="bob">${arms}
  <path d="M100 18 L106 34 L122 38 L106 43 L100 58 L94 43 L78 38 L94 34 Z" fill="#ffc94d"/><path d="M100 56 V66" stroke="#5a36e8" stroke-width="6" stroke-linecap="round"/>
  <rect x="42" y="62" width="116" height="118" rx="44" fill="#6c47ff"/><rect x="58" y="128" width="84" height="44" rx="22" fill="#8f73ff"/>
  <g class="blink"><circle cx="78" cy="96" r="17" fill="#fff"/><circle cx="122" cy="96" r="17" fill="#fff"/><circle cx="81" cy="98" r="8" fill="#1b1640"/><circle cx="125" cy="98" r="8" fill="#1b1640"/><circle cx="84" cy="95" r="3" fill="#fff"/><circle cx="128" cy="95" r="3" fill="#fff"/></g>
  <circle cx="62" cy="114" r="7" fill="#ff8fa3" opacity=".7"/><circle cx="138" cy="114" r="7" fill="#ff8fa3" opacity=".7"/>${mouth}</g></svg>`;
}
document.querySelectorAll(".mascot").forEach((m) => {
  m.innerHTML = mascotSVG(m.dataset.mood);
});

/* home + set library */
const COVERS = ["#6c47ff", "#ff6a3d", "#12a150", "#2b8fff", "#e0409a", "#f2a900", "#00a6a6"];
function coverOf(d) {
  let h = 0;
  for (const c of d.id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COVERS[h % COVERS.length];
}
function initialOf(d) {
  const w = (d.name || "?").replace(/^[^A-Za-zÀ-ÿ0-9]+/, "");
  return (w[0] || "?").toUpperCase();
}
function deckStats(d) {
  const st = S.stats[d.id] || {},
    now = Date.now();
  let m = 0,
    seen = 0,
    due = 0;
  d.qs.forEach((q, i) => {
    const s = st[i];
    if (!s) return;
    seen++;
    if (s.b >= SECURE) m++;
    if (s.rt != null || s.due <= now) due++;
  });
  return { m, seen, due, n: d.qs.length };
}
let dailyTarget = 60;
function streakDays() {
  const set = new Set(S.days || []);
  let n = 0;
  const d = new Date();
  if (!set.has(today())) d.setDate(d.getDate() - 1);
  for (;;) {
    const k =
      d.getFullYear() +
      "-" +
      String(d.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(d.getDate()).padStart(2, "0");
    if (!set.has(k)) break;
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}
function renderHome() {
  const has = lists().length > 0;
  $("welcome").hidden = has;
  $("homeMain").hidden = !has;
  const sd = streakDays();
  $("streakPill").hidden = sd < 2;
  $("streakN").textContent = sd;
  $("streakPill").title = T("{n} days in a row", { n: sd });
  const n = S.daily.date === today() ? S.daily.n : 0,
    tgt = Math.max(1, dailyTarget);
  $("goalN").textContent = `${n}/${tgt}`;
  $("goalRing").style.strokeDashoffset = String(314.16 * (1 - Math.min(1, n / tgt)));
  $("goalSub").textContent =
    n >= tgt ? T("Goal reached. Nice work!") : T("{n} questions to go", { n: tgt - n });
  if (!has) return;
  const d = deck();
  if (!d.qs.length) return;
  const ds = deckStats(d);
  $("homeSet").textContent = d.name;
  $("homeCover").textContent = initialOf(d);
  $("homeCover").style.background = coverOf(d);
  $("homeSetSub").textContent = T("{m} of {n} mastered · {d} to review", { m: ds.m, n: ds.n, d: ds.due });
  $("setTitle").textContent = d.name;
  renderSources(d);
  renderWeek();
  renderMiniSets();
  $("setWarn").hidden = !(
    d.qs.some((q) => q.o.some((o) => !String(o).trim())) ||
    (!d.gv && d.qs.some((q) => q.src && /[À-ÿ]/.test(q.q + q.o.join(" "))))
  );
}
/* wide screens only: the last 7 days you studied, and quick access to your sets */
function renderWeek() {
  const days = new Set(S.days || []),
    box = $("weekDays");
  box.innerHTML = "";
  const loc = LANG === "pt" ? "pt-BR" : "en-GB";
  for (let k = 6; k >= 0; k--) {
    const d = new Date();
    d.setDate(d.getDate() - k);
    const key =
      d.getFullYear() +
      "-" +
      String(d.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(d.getDate()).padStart(2, "0");
    const c = document.createElement("span");
    c.className = "wday" + (days.has(key) ? " on" : "") + (k === 0 ? " now" : "");
    const l = document.createElement("small");
    l.textContent = d.toLocaleDateString(loc, { weekday: "narrow" });
    const dot = document.createElement("i");
    dot.textContent = days.has(key) ? "✓" : String(d.getDate());
    c.append(l, dot);
    box.appendChild(c);
  }
  const sd = streakDays();
  $("weekStreak").textContent = sd >= 2 ? T("{n} days in a row", { n: sd }) : "";
}
function renderMiniSets() {
  const box = $("miniList");
  box.innerHTML = "";
  lists()
    .slice()
    .reverse()
    .slice(0, 4)
    .forEach((d) => {
      const ds = deckStats(d),
        pct = d.qs.length ? Math.round((100 * ds.m) / d.qs.length) : 0;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "minirow" + (d.id === S.deckId ? " on" : "");
      const cv = document.createElement("span");
      cv.className = "cover";
      cv.style.background = coverOf(d);
      cv.textContent = initialOf(d);
      const tx = document.createElement("span");
      tx.className = "mtxt";
      const nm = document.createElement("b");
      nm.textContent = d.name;
      const pr = document.createElement("span");
      pr.className = "progress";
      const fill = document.createElement("span");
      fill.style.width = pct + "%";
      fill.style.background = "var(--good)";
      pr.appendChild(fill);
      tx.append(nm, pr);
      const pc = document.createElement("small");
      pc.textContent = pct + "%";
      b.append(cv, tx, pc);
      b.addEventListener("click", () => {
        SFX.play("tap");
        if (S.deckId !== d.id) {
          S.deckId = d.id;
          recent = [];
          cur = null;
          save();
          renderAll();
        }
        go("set");
      });
      box.appendChild(b);
    });
}
let SEL = null; // set ids picked for deleting, or null when not selecting
function removeDecks(ids) {
  S.decks = S.decks.filter((d) => !ids.includes(d.id));
  ids.forEach((id) => {
    delete S.stats[id];
    delete S.fixes[id];
    delete S.topics[id];
    if (S.exams) delete S.exams[id];
  });
  if (!S.decks.some((d) => d.id === S.deckId)) fallbackDeck();
  recent = [];
  cur = null;
  save();
  renderAll();
  next();
}
function renderSelBar() {
  $("selMode").hidden = !lists().length || !!SEL;
  $("selBar").hidden = !SEL;
  $("setList").classList.toggle("selecting", !!SEL);
  if (!SEL) return;
  const n = SEL.size;
  $("selInfo").textContent = T(n === 1 ? "{n} set selected" : "{n} sets selected", { n });
  $("selDel").disabled = !n;
  $("selAll").textContent = T(n === lists().length ? "Select none" : "Select all");
  if (!n) $("selConfirm").hidden = true;
}
function renderSetList() {
  const box = $("setList");
  box.innerHTML = "";
  renderSelBar();
  if (!lists().length) {
    box.innerHTML = `<p class="hint emptysets">${T("No sets yet. Upload your notes below to make your first one.")}</p>`;
    return;
  }
  lists()
    .slice()
    .reverse()
    .forEach((d, idx) => {
      const ds = deckStats(d),
        pct = d.qs.length ? Math.round((100 * ds.m) / d.qs.length) : 0;
      const b = document.createElement("button");
      b.type = "button";
      b.className =
        "card setcard" + (d.id === S.deckId && !SEL ? " on" : "") + (SEL && SEL.has(d.id) ? " sel" : "");
      b.setAttribute("aria-pressed", SEL ? String(SEL.has(d.id)) : "false");
      b.style.setProperty("--i", Math.min(idx, 8));
      b.innerHTML = `<span class="top"><span class="pick" aria-hidden="true">${SEL && SEL.has(d.id) ? "✓" : ""}</span><span class="cover" style="background:${coverOf(d)}">${esc(initialOf(d))}</span><b>${esc(d.name)}${d.kind === "exam" ? `<span class="tag">${T("Exam")}</span>` : ""}</b></span>
      <span class="progress"><span style="width:${pct}%;background:var(--good)"></span></span>
      <span class="meta"><span>${T("{n} questions", { n: d.qs.length })}</span><span>${T("{p}% mastered", { p: pct })}</span></span>`;
      b.addEventListener("click", () => {
        SFX.play("tap");
        if (SEL) {
          SEL.has(d.id) ? SEL.delete(d.id) : SEL.add(d.id);
          renderSetList();
          return;
        }
        if (S.deckId !== d.id) {
          S.deckId = d.id;
          recent = [];
          cur = null;
          save();
          renderAll();
        }
        go("set");
      });
      box.appendChild(b);
    });
}

/* ---------------- quiz flow ---------------- */
function shuffleOpts(q) {
  const order = q.o.map((_, j) => j);
  if (q.ce) return order; // Certo / Errado stay in that order
  for (let k = order.length - 1; k > 0; k--) {
    const r = Math.floor(rand() * (k + 1));
    [order[k], order[r]] = [order[r], order[k]];
  }
  const tail = order.filter((j) => /(all|none|both) of the above/i.test(q.o[j]));
  return order.filter((j) => !tail.includes(j)).concat(tail);
}
function setButtons(mode) {
  $("knewBtn").hidden = $("guessBtn").hidden = mode !== "rate";
  $("nextBtn").hidden = mode !== "next";
  $("fixBtn").hidden = !(mode === "rate" || mode === "next");
  $("keyYes").hidden = $("keyNo").hidden = mode !== "key";
  $("flashNo").hidden = $("flashMid").hidden = $("flashYes").hidden = mode !== "flash";
}
function next() {
  if (EX) return;
  if (S.sess.n >= SESSION_LEN) {
    cur = null;
    if (VIEW === "study") showBreak();
    return;
  }
  const i = pick();
  $("pano").hidden = true;
  $("why").hidden = true;
  $("verdict").textContent = "";
  $("verdict").className = "verdict";
  $("welcome").hidden = true;
  $("quizBody").hidden = false;
  if (!deck().qs.length) {
    cur = null;
    $("welcome").hidden = false;
    $("quizBody").hidden = true;
    return;
  }
  if (i == null) {
    cur = null;
    $("qTopic").textContent = "";
    $("qText").textContent = T("Tick at least one topic to start practising.");
    $("opts").innerHTML = "";
    $("qWhy").textContent = "";
    $("qPips").innerHTML = "";
    setButtons("");
    $("qFlag").hidden = true;
    return;
  }
  turn++;
  recent.push(i);
  if (recent.length > 30) recent.shift();
  const q = deck().qs[i],
    st = stats()[i];
  cur = { i, q, order: shuffleOpts(q), tries: 0, out: new Set(), phase: "ask", typed: wantTyped(q, i) };
  $("quizBody").classList.remove("qenter");
  $("quizBody").getBoundingClientRect();
  $("quizBody").classList.add("qenter");
  $("qTopic").textContent = q.s + (q.n && q.keep ? " · " + T("Question {n}", { n: q.n }) : "");
  $("qText").textContent = q.q;
  $("qText").classList.toggle("long", q.q.length > 160 || !!q.ctx);
  $("qCtx").hidden = !q.ctx;
  if (q.ctx) {
    $("qCtxT").textContent = q.ctx;
    if (!(recent.length > 1 && deck().qs[recent[recent.length - 2]]?.ctx === q.ctx)) $("qCtx").open = true;
  }
  if (q.img) {
    $("qImg").src = q.img;
    $("qImg").alt = q.n
      ? T("Diagram: {t}, with label {n} highlighted", { t: q.s, n: q.n })
      : T("Diagram: {t}", { t: q.s });
    placeMark($("qMark"), q.box);
    $("qFig").hidden = false;
    $("qFigCap").textContent = T(
      q.box
        ? "Answer for the box highlighted in orange. Tap the diagram to zoom in."
        : "Tap the diagram to zoom in.",
    );
  } else {
    $("qFig").hidden = true;
    $("qImg").removeAttribute("src");
  }
  $("qPips").innerHTML = [1, 2, 3, 4, 5, 6]
    .map((b) => `<i class="${st && st.b >= b ? "on" : ""}"></i>`)
    .join("");
  $("qWhy").textContent = T(
    !st
      ? "New"
      : st.rt != null && turn >= st.rt
        ? "Coming back to one you missed"
        : st.due <= Date.now()
          ? "Due for review"
          : "Extra practice",
  );
  const box = $("opts");
  box.innerHTML = "";
  cur.order.forEach((j, k) => {
    const b = document.createElement("button");
    b.className = "opt";
    b.id = "opt" + k;
    b.dataset.j = j;
    b.style.setProperty("--i", k);
    b.innerHTML = `<span class="k">${k + 1}</span><span>${esc(q.o[j])}</span>`;
    b.addEventListener("click", () => choose(j));
    box.appendChild(b);
  });
  $("qFlag").hidden = !(q.f && !fixes()[i]);
  $("answerChip").hidden = true;
  cur.flash = S.mode === "flash" && answerOf(i).length > 0;
  if (cur.flash) {
    cur.typed = false;
    cur.phase = "flip";
    const card = $("flashCard");
    card.style.transition = "none";
    card.classList.remove("flipped");
    card.getBoundingClientRect();
    card.style.transition = "";
    $("flashAns").textContent = "";
    $("flashWhy").textContent = "";
    $("flashFront").hidden = false;
    $("flashBack").hidden = false;
    $("flashBack").setAttribute("aria-hidden", "true");
    $("flashFront").removeAttribute("aria-hidden");
  }
  $("flash").hidden = !cur.flash;
  $("flashKeys").hidden = !cur.flash;
  $("optKeys").hidden = !!cur.flash;
  $("typeBox").hidden = !cur.typed;
  $("opts").hidden = cur.typed || cur.flash;
  if (cur.typed) {
    const inp = $("typeIn");
    inp.value = "";
    inp.disabled = false;
    inp.classList.remove("bad", "good");
    $("typeCheck").disabled = false;
    $("typeShow").hidden = true;
    if (window.matchMedia("(hover:hover)").matches) inp.focus({ preventScroll: true });
  }
  setButtons("");
  renderSess();
  renderXP();
}
function paintOpts(final) {
  const ans = answerOf(cur.i);
  document.querySelectorAll(".opt").forEach((b) => {
    const j = +b.dataset.j;
    b.classList.remove("right", "out", "dim", "picked");
    if (cur.out.has(j)) {
      b.classList.add("out");
      b.disabled = true;
    } else if (final) {
      b.disabled = true;
      if (ans.includes(j)) b.classList.add("right");
      else b.classList.add("dim");
    } else b.disabled = false;
  });
}
function showWhy() {
  const f = factOf(cur.q, cur.i);
  if (!f) return;
  $("why").innerHTML = `<span class="lbl">${T("Why")}</span>${esc(f)}`;
  $("why").hidden = false;
}
function choose(j) {
  if (!cur || cur.phase === "done" || cur.phase === "rate" || cur.out.has(j)) return;
  if (cur.phase === "key") {
    cur.pick = j;
    SFX.play("tap");
    document.querySelectorAll(".opt").forEach((b) => b.classList.toggle("picked", +b.dataset.j === j));
    return;
  }
  if (cur.phase === "keypick") {
    fixes()[cur.i] = [j];
    save();
    paintOpts(true);
    cur.phase = "done";
    S.sess.found++;
    SFX.play("found");
    gain(5, document.querySelector(".opt.right"));
    $("verdict").textContent = T("Saved as the answer. This one will come back soon so it sticks.");
    $("verdict").className = "verdict good";
    finishQuestion();
    setButtons("next");
    $("nextBtn").focus({ preventScroll: true });
    return;
  }
  if (cur.phase === "fix") {
    fixes()[cur.i] = [j];
    save();
    cur.phase = "done";
    paintOpts(true);
    $("verdict").textContent = T("Answer key updated for this question.");
    $("verdict").className = "verdict good";
    $("qFlag").hidden = true;
    setButtons("next");
    return;
  }
  const ans = answerOf(cur.i);
  if (!ans.length) {
    cur.phase = "key";
    cur.pick = j;
    SFX.play("tap");
    document.querySelectorAll(".opt").forEach((b) => {
      b.classList.toggle("picked", +b.dataset.j === j);
    });
    $("verdict").textContent = T(
      "Your file has no answer key for this one. Check your notes: were you right?",
    );
    $("verdict").className = "verdict ask";
    setButtons("key");
    return;
  }
  if (ans.includes(j)) {
    paintOpts(true);
    correctFlow(false);
    return;
  }
  cur.out.add(j);
  paintOpts(false);
  wrongFlow(j);
}
function correctFlow(typed) {
  $("pano").hidden = true;
  showWhy();
  const el = typed ? $("typeIn") : document.querySelector(".opt.right");
  if (cur.tries === 0) {
    cur.phase = "rate";
    S.sess.first++;
    cur.wasTyped = typed && !cur.usedChoices;
    SFX.play("correct");
    buzz(14);
    bumpCombo();
    gain(cur.wasTyped ? 15 : 10, el);
    $("verdict").textContent = T(
      cur.wasTyped ? "Correct! You wrote it from memory. How sure were you?" : "Correct. How sure were you?",
    );
    $("verdict").className = "verdict good";
    setButtons("rate");
    $("knewBtn").focus({ preventScroll: true });
  } else {
    cur.phase = "done";
    S.sess.found++;
    SFX.play("found");
    gain(5, el);
    $("verdict").textContent = T("You found it. This one will come back soon so it sticks.");
    $("verdict").className = "verdict good";
    finishQuestion();
    setButtons("next");
    $("nextBtn").focus({ preventScroll: true });
  }
}
function wrongFlow(j) {
  cur.tries++;
  if (cur.tries === 1) {
    record(cur.i, "missed");
    S.sess.topics[cur.q.s] = (S.sess.topics[cur.q.s] || 0) + 1;
    if (j != null) noteMixup(cur.q, j);
  }
  combo = 0;
  renderXP();
  SFX.play("wrong");
  buzz(40);
  $("verdict").textContent = T(
    cur.typed
      ? "That's not it. Read the panorama, then try again."
      : "Not this one. Read the panorama, then choose again.",
  );
  $("verdict").className = "verdict bad";
  renderPanorama(Math.min(3, cur.tries));
  renderSide();
}
function rate(result) {
  if (!cur || cur.phase !== "rate") return;
  record(cur.i, result);
  if (cur.wasTyped && result === "knew") {
    const s = stats()[cur.i];
    if (s) s.w = (s.w || 0) + 1;
  }
  cur.phase = "done";
  finishQuestion();
  SFX.play("swoosh");
  next();
}
function flipCard() {
  if (!cur || !cur.flash || cur.phase !== "flip") return;
  const q = cur.q,
    ans = answerOf(cur.i).map((j) => q.o[j]);
  $("flashAns").textContent = ans.join(" · ");
  const f = factOf(q, cur.i);
  $("flashWhy").textContent = f && f !== ans.join(" · ") ? f : "";
  $("flashFront").setAttribute("aria-hidden", "true");
  $("flashBack").removeAttribute("aria-hidden");
  $("flashCard").classList.add("flipped");
  buzz(8);
  cur.phase = "flashrate";
  SFX.play("swoosh");
  $("verdict").textContent = T("How well did you know it?");
  $("verdict").className = "verdict ask";
  setButtons("flash");
  $("flashYes").focus({ preventScroll: true });
}
function flashRate(result) {
  if (!cur || cur.phase !== "flashrate") return;
  record(cur.i, result);
  if (result === "missed") {
    S.sess.topics[cur.q.s] = (S.sess.topics[cur.q.s] || 0) + 1;
    combo = 0;
    renderXP();
  } else {
    if (result === "knew") {
      S.sess.first++;
      bumpCombo();
    }
    gain(result === "knew" ? 8 : 4, $("flashCard"));
  }
  SFX.play(result === "missed" ? "tap" : "correct");
  cur.phase = "done";
  finishQuestion();
  next();
}
$("flashCard").addEventListener("click", flipCard);
$("flashNo").addEventListener("click", () => flashRate("missed"));
$("flashMid").addEventListener("click", () => flashRate("guessed"));
$("flashYes").addEventListener("click", () => flashRate("knew"));
function finishQuestion() {
  S.sess.n++;
  save();
  renderSide();
}
function renderSess() {
  const n = Math.min(S.sess.n + 1, SESSION_LEN);
  $("sessTxt").textContent = T("Session {s} · question {n} of {t}", { s: S.sess.num, n, t: SESSION_LEN });
  $("sessBar").style.width = (100 * S.sess.n) / SESSION_LEN + "%";
}
function showBreak(quiet) {
  if (!quiet) {
    go("done");
    SFX.play("done");
    confetti(160);
  }
  $("bXP").textContent = "+" + (S.sess.xp || 0);
  $("bFirst").textContent = S.sess.first;
  $("bFound").textContent = S.sess.found;
  $("bToday").textContent = S.daily.date === today() ? S.daily.n : 0;
  const weak = Object.entries(S.sess.topics).sort((a, b) => b[1] - a[1])[0];
  $("bWeak").textContent = weak
    ? T("The topic that needed the most help this session was {t}. It will come up more next time.", {
        t: weak[0],
      })
    : T("No slips this session. The next one will reach further back into older questions.");
  $("reflect").value = "";
  $("reflectSaved").textContent = "";
  $("nextSess").focus({ preventScroll: true });
}
$("nextSess").addEventListener("click", () => {
  const t = $("reflect").value.trim();
  if (t) {
    S.journal.push({ d: today(), t });
  }
  S.sess = { num: S.sess.num + 1, n: 0, first: 0, found: 0, topics: {}, xp: 0 };
  combo = 0;
  save();
  go("study");
  next();
});
$("knewBtn").addEventListener("click", () => rate("knew"));
$("keyYes").addEventListener("click", () => {
  if (!cur || cur.phase !== "key") return;
  fixes()[cur.i] = [cur.pick];
  save();
  cur.phase = "ask";
  paintOpts(true);
  correctFlow(false);
});
$("keyNo").addEventListener("click", () => {
  if (!cur || cur.phase !== "key") return;
  record(cur.i, "missed");
  S.sess.topics[cur.q.s] = (S.sess.topics[cur.q.s] || 0) + 1;
  noteMixup(cur.q, cur.pick);
  cur.tries = 1;
  cur.out.add(cur.pick);
  cur.phase = "keypick";
  combo = 0;
  renderXP();
  SFX.play("wrong");
  buzz(40);
  paintOpts(false);
  setButtons("");
  $("verdict").textContent = T("Then tap the right answer from your notes, so I can remember it.");
  $("verdict").className = "verdict";
  renderSide();
});
$("guessBtn").addEventListener("click", () => rate("guessed"));
$("nextBtn").addEventListener("click", () => {
  SFX.play("swoosh");
  next();
});
$("fixBtn").addEventListener("click", () => {
  if (cur.phase === "rate") record(cur.i, "knew");
  if (cur.phase === "rate") {
    finishQuestion();
  }
  cur.phase = "fix";
  cur.out = new Set();
  $("typeBox").hidden = true;
  $("opts").hidden = false;
  document.querySelectorAll(".opt").forEach((b) => {
    b.disabled = false;
    b.classList.remove("dim", "right", "out");
  });
  $("verdict").textContent = T("Tap the option your notes say is correct.");
  $("verdict").className = "verdict";
  setButtons("");
});
document.addEventListener("keydown", (e) => {
  if (e.target.matches("textarea,input,select") || !$("viewer").hidden) return;
  if (/^[1-9]$/.test(e.key) && EX && !$("examCard").hidden) {
    const b = $("ex" + (+e.key - 1));
    if (b) {
      e.preventDefault();
      b.click();
    }
    return;
  }
  if (VIEW === "study" && cur && cur.flash) {
    if (cur.phase === "flip" && (e.key === " " || e.key === "Enter")) {
      e.preventDefault();
      flipCard();
      return;
    }
    if (cur.phase === "flashrate" && /^[1-3]$/.test(e.key)) {
      e.preventDefault();
      flashRate(["missed", "guessed", "knew"][+e.key - 1]);
      return;
    }
  }
  if (/^[1-9]$/.test(e.key)) {
    const b = $("opt" + (+e.key - 1));
    if (b && !b.disabled && VIEW === "study" && !$("opts").hidden) {
      e.preventDefault();
      b.click();
    }
  } else if (e.key === "Enter" && VIEW === "study") {
    if (!$("knewBtn").hidden) {
      e.preventDefault();
      rate("knew");
    } else if (!$("nextBtn").hidden) {
      e.preventDefault();
      next();
    }
  }
});

/* ---------------- mastery, plan and patterns ---------------- */
function topicState(t) {
  const qs = deck().qs,
    st = stats(),
    now = Date.now();
  let tot = 0,
    seen = 0,
    rs = 0,
    ev = 0,
    overdue = 0;
  qs.forEach((q, i) => {
    if (q.s !== t) return;
    tot++;
    const s = st[i];
    rs += strength(s, now);
    if (s) {
      seen++;
      ev += s.n;
      if (s.b >= 2 && s.due && now > s.due + INTERVAL[Math.max(1, s.b)]) overdue++;
    }
  });
  const str = tot ? rs / tot : 0;
  if (!seen) return { label: T("Not started"), cls: "", evidence: 0, str };
  if (seen < 0.25 * tot) return { label: T("Introduced"), cls: "s-intro", evidence: ev, str };
  if (overdue / seen > 0.3 && str >= 0.35)
    return { label: T("Needs revision"), cls: "s-rev", evidence: ev, str };
  if (str < 0.4) return { label: T("Developing"), cls: "s-dev", evidence: ev, str };
  if (str < 0.75) return { label: T("Proficient"), cls: "s-prof", evidence: ev, str };
  return { label: T("Advanced"), cls: "s-adv", evidence: ev, str };
}
function weakestTopic() {
  const ts = topicList();
  if (!ts.length) return null;
  const seen = ts.filter((t) => topicState(t).evidence > 0);
  const list = seen.length ? seen : ts;
  return list.map((t) => ({ t, s: topicState(t) })).sort((a, b) => a.s.str - b.s.str)[0];
}
function onlyTopic() {
  const m = S.topics[S.deckId];
  if (!m) return null;
  const on = topicList().filter((t) => m[t] !== false);
  return on.length === 1 ? on[0] : null;
}
function renderToday() {
  const qs = deck().qs;
  $("todayCard").hidden = !qs.length;
  if (!qs.length) return;
  const st = stats(),
    now = Date.now();
  let due = 0,
    back = 0,
    fresh = 0;
  pool().forEach((i) => {
    const s = st[i];
    if (!s) fresh++;
    else if (s.rt != null) back++;
    else if (s.due <= now) due++;
  });
  const w = weakestTopic();
  const parts = [];
  if (back) parts.push(T(back > 1 ? "{n} questions you missed" : "{n} question you missed", { n: back }));
  if (due) parts.push(T(due > 1 ? "{n} reviews due" : "{n} review due", { n: due }));
  if (fresh) parts.push(T(fresh > 1 ? "{n} new" : "{n} new one", { n: fresh }));
  const left = Math.max(0, Math.round((S.minutes || 30) * 2) - S.daily.n);
  let txt = parts.length
    ? T("Ready for you: {list}.", { list: parts.join(", ") }) + " "
    : T("Everything is up to date. Extra practice now strengthens what you know.") + " ";
  if (w && w.s.evidence) txt += T("Weakest area: {t} ({s}).", { t: w.t, s: w.s.label.toLowerCase() }) + " ";
  txt +=
    left > 0
      ? T("About {n} minutes of practice left today.", { n: Math.ceil(left / 2) })
      : T("You've done today's practice. A break is a good next step.");
  $("todayTxt").textContent = txt;
  const only = onlyTopic();
  if (only) {
    $("focusBtn").textContent = T("Practise all topics");
    $("focusBtn").dataset.mode = "all";
  } else if (w && w.s.evidence) {
    $("focusBtn").textContent = T("Focus on {t}", { t: w.t });
    $("focusBtn").dataset.mode = w.t;
  } else {
    $("focusBtn").textContent = T("Start practising");
    $("focusBtn").dataset.mode = "start";
  }
}
$("focusBtn").addEventListener("click", () => {
  const mode = $("focusBtn").dataset.mode;
  if (mode === "all") {
    setAll(true);
  } else if (mode && mode !== "start") {
    const m = (S.topics[S.deckId] = {});
    topicList().forEach((t) => (m[t] = t === mode));
    save();
    renderSide();
    cur = null;
    next();
  }
  startStudy();
});
$("mockOpenBtn").addEventListener("click", () => {
  go("set");
  $("mockBox").scrollIntoView({ block: "center" });
  $("mockLen").focus({ preventScroll: true });
});
$("studyMin").addEventListener("change", (e) => {
  S.minutes = +e.target.value;
  save();
  renderSide();
});
function noteMixup(q, j) {
  const m = (S.mistakes[S.deckId] ||= {});
  const key = q.s + "\uE000" + q.o[j];
  m[key] = (m[key] || 0) + 1;
}
function renderMixups() {
  const m = S.mistakes[S.deckId] || {};
  const top = Object.entries(m)
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  $("mixBox").hidden = !top.length;
  $("mixList").innerHTML = top
    .map(([k, c]) => {
      const [t, o] = k.split("\uE000");
      return `<li><b>${esc(o)}</b> <span class="hint">${T("chosen wrongly {c}× in {t}", { c, t: esc(t) })}</span></li>`;
    })
    .join("");
}
function renderTrend() {
  const h = S.history[S.deckId] || {};
  const days = Object.keys(h)
    .sort((a, b) => a.localeCompare(b))
    .slice(-14);
  $("trendBox").hidden = !deck().qs.length;
  $("progressPanel").hidden = !deck().qs.length;
  $("spark").hidden = days.length < 2;
  if (days.length < 2) {
    $("spark").innerHTML = "";
    $("trendTxt").textContent = T("Your progress line appears after your second day of practice.");
    return;
  }
  const W = 300,
    H = 56,
    pad = 4,
    xs = (k) => pad + (k * (W - 2 * pad)) / (days.length - 1),
    ys = (v) => H - pad - (v / 100) * (H - 2 * pad);
  const pts = days.map((d, k) => `${xs(k).toFixed(1)},${ys(h[d]).toFixed(1)}`);
  const last = days[days.length - 1],
    first = days[0];
  $("spark").innerHTML =
    `<line x1="0" x2="${W}" y1="${ys(50)}" y2="${ys(50)}" stroke="var(--line)" stroke-dasharray="3 4"/>` +
    `<polygon points="${xs(0)},${H - pad} ${pts.join(" ")} ${xs(days.length - 1)},${H - pad}" fill="var(--accent-soft)"/>` +
    `<polyline points="${pts.join(" ")}" fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke"/>` +
    `<circle cx="${xs(days.length - 1)}" cy="${ys(h[last])}" r="3.5" fill="var(--accent)"/>`;
  const diff = h[last] - h[first];
  $("trendTxt").textContent = T(
    diff >= 0
      ? "{p}% today, up {d} points over {n} days of practice."
      : "{p}% today, down {d} points over {n} days of practice.",
    { p: h[last], d: Math.abs(diff), n: days.length },
  );
}

/* ---------------- mock exam ---------------- */
let EX = null,
  exTick = null;
function keyedCount() {
  let k = 0;
  deck().qs.forEach((q, i) => {
    if (answerOf(i).length && topicOn(q.s)) k++;
  });
  return k;
}
function renderMockLast() {
  renderFullBox();
  {
    const k = keyedCount();
    $("mockAvail").textContent = k ? T("(up to {n})", { n: k }) : "";
    $("mockLen").max = Math.max(1, k);
  }
  const mp = S.mockPref;
  if (mp && !renderMockLast.done) {
    $("mockLen").value = String(mp.n);
    $("mockMin").value = mp.mins;
    $("mockFree").checked = !!mp.free;
    $("mockMin").disabled = !!mp.free;
    renderMockLast.done = 1;
  }
  const list = S.exams[S.deckId] || [];
  $("mockBox").hidden = !deck().qs.length;
  const fmt = (d) => {
    try {
      return new Date(d + "T12:00")
        .toLocaleDateString(LANG === "pt" ? "pt-BR" : "en-GB", { day: "numeric", month: "short" })
        .replace(/\.$/, "");
    } catch {
      return d;
    }
  };
  $("mockLast").textContent = list.length
    ? T("Last mock exam: {p}% on {d}.", { p: list[list.length - 1].pct, d: fmt(list[list.length - 1].d) }) +
      (list.length > 1 ? " " + T("Previous: {p}%.", { p: list[list.length - 2].pct }) : "")
    : "";
}
function startExam(full) {
  if (full === true) {
    let items = [];
    deck().qs.forEach((q, i) => {
      if (answerOf(i).length) items.push(i);
    });
    const want = Math.max(1, Math.min(items.length, Math.round(+$("fullLen").value) || items.length));
    items = items.slice(0, want);
    deck().fullN = want;
    if (!items.length) {
      toast(T("Answer a few questions in practice first, so I know the answers for the exam."));
      return;
    }
    const mins = Math.max(1, +$("fullMin").value || deck().minutes || 240),
      free = $("fullFree").checked;
    deck().minutes0 ||= deck().minutes;
    deck().minutes = mins;
    deck().penalty = $("fullPen").checked;
    deck().free = free;
    save();
    EX = {
      deckId: S.deckId,
      items,
      k: 0,
      picks: [],
      start: Date.now(),
      limit: free ? 0 : mins * 60e3,
      full: true,
      pen: deck().penalty,
    };
    go("exam");
    $("exRun").hidden = false;
    $("exReport").hidden = true;
    clearInterval(exTick);
    exTick = setInterval(tickExam, 1000);
    tickExam();
    showExamQ();
    return;
  }
  const n = Math.max(1, Math.round(+$("mockLen").value) || 20),
    qs = deck().qs;
  const by = {};
  pool().forEach((i) => {
    if (answerOf(i).length) (by[qs[i].s] ||= []).push(i);
  });
  Object.values(by).forEach((a) => {
    for (let k = a.length - 1; k > 0; k--) {
      const r = Math.floor(rand() * (k + 1));
      [a[k], a[r]] = [a[r], a[k]];
    }
  });
  const lists = Object.values(by).sort(() => rand() - 0.5),
    chosen = [];
  while (chosen.length < n && lists.some((a) => a.length))
    for (const a of lists) {
      if (a.length && chosen.length < n) chosen.push(a.shift());
    }
  if (!chosen.length) {
    toast(T("Answer a few questions in practice first, so I know the answers for the exam."));
    return;
  }
  const mins = Math.max(1, +$("mockMin").value || chosen.length),
    free = $("mockFree").checked;
  S.mockPref = { n, mins, free };
  save();
  EX = { deckId: S.deckId, items: chosen, k: 0, picks: [], start: Date.now(), limit: free ? 0 : mins * 60e3 };
  go("exam");
  $("exRun").hidden = false;
  $("exReport").hidden = true;
  clearInterval(exTick);
  exTick = setInterval(tickExam, 1000);
  tickExam();
  showExamQ();
  $("examCard").scrollIntoView({ behavior: "smooth", block: "start" });
}
function tickExam() {
  if (!EX) return;
  const free = !EX.limit,
    left = free ? Date.now() - EX.start : Math.max(0, EX.limit - (Date.now() - EX.start));
  const mm = Math.floor(left / 60000),
    ss = Math.floor((left % 60000) / 1000),
    hh = Math.floor(left / 3600000);
  const clock = hh
    ? `${hh}:${String(mm % 60).padStart(2, "0")}:${String(ss).padStart(2, "0")}`
    : `${mm}:${String(ss).padStart(2, "0")}`;
  $("exTimer").textContent = free ? T("{t} so far", { t: clock }) : T("{t} left", { t: clock });
  $("exTimer").classList.toggle("low", !free && left < 3 * 60e3);
  if (!free && left <= 0) finishExam(true);
}
function showExamQ() {
  const i = EX.items[EX.k],
    q = deck().qs[i];
  $("exMeta").textContent = T("Question {n} of {t}", { n: EX.k + 1, t: EX.items.length }) + ` · ${q.s}`;
  $("exText").textContent = (EX.full && q.n ? q.n + ". " : "") + q.q;
  $("exText").classList.toggle("long", q.q.length > 160 || !!q.ctx);
  $("exCtx").hidden = !q.ctx;
  if (q.ctx) {
    const prev = EX.k > 0 && deck().qs[EX.items[EX.k - 1]].ctx === q.ctx;
    $("exCtxT").textContent = q.ctx;
    if (!prev) $("exCtx").open = true;
  }
  $("exSkip").hidden = !EX.full;
  if (q.img) {
    $("exImg").src = q.img;
    $("exImg").alt = T("Diagram: {t}", { t: q.s });
    placeMark($("exMark"), q.box);
    $("exFig").hidden = false;
  } else {
    $("exFig").hidden = true;
  }
  const box = $("exOpts");
  box.innerHTML = "";
  (EX.full ? q.o.map((_, j) => j) : shuffleOpts(q)).forEach((j, k) => {
    const b = document.createElement("button");
    b.className = "opt";
    b.id = "ex" + k;
    b.style.setProperty("--i", k);
    const lab = EX.full ? (q.ce ? (j ? "E" : "C") : String.fromCharCode(65 + j)) : k + 1;
    b.innerHTML = `<span class="k">${lab}</span><span>${esc(q.o[j])}</span>`;
    b.addEventListener("click", () => {
      SFX.play("tap");
      EX.picks.push(j);
      EX.k++;
      if (EX.k >= EX.items.length) finishExam(false);
      else showExamQ();
    });
    box.appendChild(b);
  });
  $("exProgress").textContent = EX.full
    ? T("{n} answered, {b} left blank", {
        n: EX.picks.filter((p) => p >= 0).length,
        b: EX.picks.filter((p) => p < 0).length,
      })
    : T("{n} answered", { n: EX.k });
}
function finishExam(timeUp) {
  if (!EX) return;
  clearInterval(exTick);
  const ex = EX;
  EX = null;
  const qs = deck().qs,
    by = {},
    missed = [];
  let right = 0,
    wrong = 0,
    blank = 0;
  ex.items.forEach((i, k) => {
    const q = qs[i],
      t = (by[q.s] ||= { r: 0, n: 0, w: 0, b: 0 });
    t.n++;
    if (k >= ex.picks.length || ex.picks[k] < 0) {
      blank++;
      t.b++;
      missed.push({ q, chosen: null });
      if (ex.full) record(i, "missed");
      return;
    }
    const ok = answerOf(i).includes(ex.picks[k]);
    if (ok) {
      right++;
      t.r++;
      record(i, "knew");
    } else {
      wrong++;
      t.w++;
      missed.push({ q, chosen: q.o[ex.picks[k]] });
      record(i, "missed");
      noteMixup(q, ex.picks[k]);
    }
  });
  const total = ex.items.length,
    pct = Math.round((100 * right) / total),
    secs = Math.round((Date.now() - ex.start) / 1000);
  SFX.play("done");
  if (pct >= 70) confetti(160);
  gain(right * 2);
  const prev = (S.exams[S.deckId] || []).filter((x) => !!x.full === !!ex.full).slice(-1)[0];
  const net = right - wrong;
  (S.exams[S.deckId] ||= []).push(
    Object.assign(
      { d: today(), pct, right, total, secs },
      ex.full ? { full: 1, wrong, blank, net, pen: ex.pen ? 1 : 0 } : {},
    ),
  );
  save();
  const topics = Object.entries(by)
    .map(([t, v]) => ({ t, ...v, p: Math.round((100 * v.r) / v.n) }))
    .sort((a, b) => a.p - b.p);
  const weak = topics
    .filter((x) => x.p < 70)
    .slice(0, 3)
    .map((x) => x.t);
  $("exRun").hidden = true;
  const R = $("exReport");
  R.hidden = false;
  R.innerHTML = `
    <h2 style="font-family:var(--display);margin:0;font-size:24px">${T(timeUp ? "Time's up. Here's how it went." : ex.full ? "Exam finished" : "Mock exam finished")}</h2>
    <div class="score"><b>${ex.full && ex.pen ? net : pct + "%"}</b><span>${ex.full ? T("{r} right, {w} wrong, {b} blank", { r: right, w: wrong, b: blank }) + (ex.pen ? " · " + T("net score = right − wrong") : " · " + pct + "%") : T("{r} of {t} right", { r: right, t: total })} · ${Math.floor(secs / 3600) ? Math.floor(secs / 3600) + " h " : ""}${Math.floor((secs % 3600) / 60)} min ${secs % 60} s${prev ? ` · ${T("last time {p}%", { p: prev.pct })} (${pct >= prev.pct ? "+" : ""}${pct - prev.pct})` : ""}</span></div>
    <p class="note" style="margin:0">${T(ex.full ? "Marked with the answer key you uploaded. Your official result can differ if the exam board changes the key." : "This is a practice estimate from your own question list, not an official grade.")}</p>
    <div class="tblwrap"><table class="tbl"><thead><tr><th>${T("Topic")}</th><th>${T("Right")}</th>${ex.full ? `<th>${T("Wrong")}</th><th>${T("Blank")}</th>` : ""}</tr></thead><tbody>${topics.map((x) => `<tr><td>${esc(x.t)}</td><td>${x.r} / ${x.n} (${x.p}%)</td>${ex.full ? `<td>${x.w}</td><td>${x.b}</td>` : ""}</tr>`).join("")}</tbody></table></div>
    ${
      missed.length
        ? `<div><span class="lbl2">${T("To review ({n})", { n: missed.length })}</span><ol class="review">${missed
            .slice(0, 12)
            .map(
              (m) =>
                `<li>${esc(m.q.q)}<br><span>${m.chosen ? T("You chose: {o}", { o: esc(m.chosen) }) : T("Not answered")}</span></li>`,
            )
            .join(
              "",
            )}</ol><p class="hint">${T("These come back first in practice, with the panorama to guide you to the answer.")}</p></div>`
        : `<p>${T("Every question right. Next time, try a longer exam.")}</p>`
    }
    <p style="margin:0">${weak.length ? T("Next step: focus on {t}.", { t: weak.join(", ") }) : T("No weak topics stood out. Keep up regular reviews.")}</p>
    <div class="row">${weak.length ? `<button class="btn primary" id="exFocus">${T(weak.length > 1 ? "Practise these topics" : "Practise this topic")}</button>` : ""}<button class="btn ghost" id="exBack">${T("Back to practice")}</button></div>`;
  missed.forEach((m) => {
    const i = qs.indexOf(m.q);
    const s = stats()[i];
    if (s) {
      s.rt = turn;
    }
  });
  save();
  if ($("exFocus"))
    $("exFocus").addEventListener("click", () => {
      const m = (S.topics[S.deckId] = {});
      topicList().forEach((t) => (m[t] = weak.includes(t)));
      closeExam();
      startStudy();
    });
  $("exBack").addEventListener("click", closeExam);
  R.scrollIntoView({ behavior: "smooth", block: "start" });
  renderSide();
}
function closeExam() {
  save();
  renderSide();
  cur = null;
  next();
  go("set");
}
$("mockStart").addEventListener("click", () => startExam(false));
$("fullStart").addEventListener("click", () => startExam(true));
const clampN = (el) => {
  const mx = +el.max || 999;
  let v = Math.round(+el.value);
  if (!Number.isFinite(v) || v < 1) v = 1;
  if (v > mx) v = mx;
  el.value = v;
  return v;
};
$("mockLen").addEventListener("change", () => {
  $("mockMin").value = clampN($("mockLen"));
});
$("fullLen").addEventListener("change", () => {
  const d = deck(),
    v = clampN($("fullLen")),
    all = +$("fullLen").max;
  if (d.minutes && all) $("fullMin").value = Math.max(1, Math.round(((d.minutes0 || d.minutes) * v) / all));
  d.minutes0 ||= d.minutes;
});
$("mockFree").addEventListener("change", (e) => {
  $("mockMin").disabled = e.target.checked;
});
$("fullFree").addEventListener("change", (e) => {
  $("fullMin").disabled = e.target.checked;
});
$("exSkip").addEventListener("click", () => {
  if (!EX) return;
  SFX.play("tap");
  EX.picks.push(-1);
  EX.k++;
  if (EX.k >= EX.items.length) finishExam(false);
  else showExamQ();
});
function renderFullBox() {
  const d = deck(),
    on = d.kind === "exam" && d.qs.length;
  $("fullBox").hidden = !on;
  if (!on) return;
  const keyed = d.qs.filter((q, i) => answerOf(i).length).length;
  $("fullInfo").textContent =
    T(
      "All {n} questions in the original order, with the time you choose. You can leave questions blank and no hints appear until the end.",
      { n: keyed },
    ) +
    (keyed < d.qs.length
      ? " " +
        T("{m} questions without an answer key are left out until you confirm them in practice.", {
          m: d.qs.length - keyed,
        })
      : "");
  $("fullAvail").textContent = T("(up to {n})", { n: keyed });
  $("fullLen").max = keyed;
  $("fullLen").value = Math.min(keyed, d.fullN || keyed);
  $("fullMin").value = d.minutes || 240;
  $("fullPen").checked = !!d.penalty;
  $("fullFree").checked = !!d.free;
  $("fullMin").disabled = !!d.free;
  const last = (S.exams[d.id] || []).filter((x) => x.full).slice(-1)[0];
  $("fullLast").textContent = last
    ? T("Last full exam: {r} right, {w} wrong, {b} blank ({p}%).", {
        r: last.right,
        w: last.wrong,
        b: last.blank,
        p: last.pct,
      })
    : "";
}
$("exEnd").addEventListener("click", () => finishExam(false));

/* ---------------- side panels ---------------- */
function boxColor(b) {
  return ["var(--b0)", "var(--b1)", "var(--b2)", "var(--b3)", "var(--b4)", "var(--b5)", "var(--b5)"][b];
}

/* ---------- study calendar: days you studied, days you missed ---------- */
let CAL = null; // first day of the month on show
function dayKey(d) {
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}
function bestStreak() {
  const keys = [...new Set(S.days || [])].sort((a, b) => a.localeCompare(b));
  let best = 0,
    run = 0,
    prev = null;
  keys.forEach((k) => {
    const d = new Date(k + "T12:00:00");
    run = prev && Math.round((d - prev) / 864e5) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  });
  return best;
}
function renderCalendar(dir) {
  const loc = LANG === "pt" ? "pt-BR" : "en-GB",
    mondayFirst = LANG !== "pt";
  if (!CAL) {
    const n = new Date();
    CAL = new Date(n.getFullYear(), n.getMonth(), 1);
  }
  const days = new Set(S.days || []),
    counts = S.dayN || {},
    todayK = today();
  const first = [...days].sort((a, b) => a.localeCompare(b))[0] || todayK; // days before you started don't count as missed
  const target = Math.max(1, dailyTarget);
  $("calTitle").textContent = CAL.toLocaleDateString(loc, { month: "long", year: "numeric" }).replace(
    /^./,
    (c) => c.toUpperCase(),
  );
  calWeekdays(loc, mondayFirst);
  const grid = $("calGrid");
  grid.innerHTML = "";
  const lead = (CAL.getDay() - (mondayFirst ? 1 : 0) + 7) % 7;
  const nDays = new Date(CAL.getFullYear(), CAL.getMonth() + 1, 0).getDate();
  for (let k = 0; k < lead; k++) {
    const e = document.createElement("span");
    e.className = "cday c-blank";
    grid.appendChild(e);
  }
  let monthN = 0;
  for (let d = 1; d <= nDays; d++) {
    const date = new Date(CAL.getFullYear(), CAL.getMonth(), d),
      key = dayKey(date),
      n = counts[key] || 0;
    const state = dayState(key, days.has(key), n >= target, todayK, first);
    if (state === "done" || state === "goal") monthN++;
    grid.appendChild(calDay(date, d, state, n, target, key === todayK, loc));
  }
  const now = new Date(),
    isThis = CAL.getFullYear() === now.getFullYear() && CAL.getMonth() === now.getMonth();
  $("calNext").disabled = isThis;
  $("calToday").hidden = isThis;
  $("calMonthN").textContent = monthN;
  $("calMonthTxt").textContent = T(monthN === 1 ? "day this month" : "days this month");
  $("calStreak").textContent = streakDays();
  $("calBest").textContent = bestStreak();
  $("calInfo").textContent = "";
  if (dir && !REDUCED.matches) calSlide(grid, dir);
}
function calWeekdays(loc, mondayFirst) {
  const wk = $("calWk");
  wk.innerHTML = "";
  for (let k = 0; k < 7; k++) {
    const d = new Date(2024, 0, (mondayFirst ? 1 : 7) + k);
    const s = document.createElement("span");
    s.textContent = d.toLocaleDateString(loc, { weekday: "narrow" });
    wk.appendChild(s);
  }
}
function calSlide(grid, dir) {
  // the new month slides in from the side it came from, days popping in one after another
  try {
    grid.animate(
      [
        { opacity: 0, transform: `translateX(${dir * 40}px)` },
        { opacity: 1, transform: "none" },
      ],
      { duration: 520, easing: springEase() },
    );
  } catch {
    /* no animation */
  }
  [...grid.children].forEach((c, k) => {
    try {
      c.animate(
        [
          { transform: "scale(.7)", opacity: 0 },
          { transform: "none", opacity: 1 },
        ],
        { duration: 420, delay: Math.min(k, 40) * 8, easing: springEase(), fill: "backwards" },
      );
    } catch {
      /* no animation */
    }
  });
}
function dayState(key, studied, goalMet, todayK, first) {
  if (studied) return goalMet ? "goal" : "done";
  if (key === todayK) return "pending";
  if (key > todayK) return "future";
  return key >= first ? "miss" : "before";
}
function calDay(date, d, state, n, target, isToday, loc) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "cday c-" + state;
  b.textContent = d;
  b.setAttribute("role", "gridcell");
  if (isToday) b.classList.add("c-now");
  if (state === "done" || state === "goal")
    b.style.setProperty("--lvl", Math.min(1, 0.45 + (n / target) * 0.55).toFixed(2));
  const label = date.toLocaleDateString(loc, { weekday: "long", day: "numeric", month: "long" }),
    what = calWhat(state, n);
  b.setAttribute("aria-label", label + ": " + what);
  b.title = what;
  b.addEventListener("click", () => {
    $("calGrid")
      .querySelectorAll(".cday.c-sel")
      .forEach((x) => x.classList.remove("c-sel"));
    b.classList.add("c-sel");
    $("calInfo").textContent = label.replace(/^./, (c) => c.toUpperCase()) + " · " + what;
    SFX.play("tap");
  });
  return b;
}
function calWhat(state, n) {
  if (state === "goal") return T("{n} questions · goal met", { n });
  if (state === "done") return n ? T(n === 1 ? "1 question" : "{n} questions", { n }) : T("Studied");
  if (state === "miss") return T("Didn't study");
  if (state === "pending") return T("Today: not studied yet");
  if (state === "future") return T("Still to come");
  return T("Before you started");
}
function moveCal(step) {
  CAL = new Date(CAL.getFullYear(), CAL.getMonth() + step, 1);
  const n = new Date();
  if (CAL > new Date(n.getFullYear(), n.getMonth(), 1)) CAL = new Date(n.getFullYear(), n.getMonth(), 1);
  renderCalendar(step);
  SFX.play("tap");
  buzz(6);
}
$("calPrev").addEventListener("click", () => moveCal(-1));
$("calNext").addEventListener("click", () => moveCal(1));
$("calToday").addEventListener("click", () => {
  const n = new Date();
  const step = CAL < new Date(n.getFullYear(), n.getMonth(), 1) ? 1 : -1;
  CAL = null;
  renderCalendar(step);
});
{
  // swipe left or right on the calendar to change month
  let sx = null;
  $("calGrid").addEventListener(
    "pointerdown",
    (e) => {
      sx = e.clientX;
    },
    { passive: true },
  );
  $("calGrid").addEventListener(
    "pointerup",
    (e) => {
      if (sx == null) return;
      const dx = e.clientX - sx;
      sx = null;
      if (Math.abs(dx) > 50) {
        if (dx < 0 && !$("calNext").disabled) moveCal(1);
        else if (dx > 0) moveCal(-1);
      }
    },
    { passive: true },
  );
}
function renderSide() {
  const qs = deck().qs,
    st = stats(),
    now = Date.now();
  let m = 0,
    l = 0,
    n = 0,
    rsum = 0;
  qs.forEach((q, i) => {
    const s = st[i];
    if (!s) n++;
    else if (s.b >= SECURE) m++;
    else l++;
    rsum += strength(s, now);
  });
  const ready = qs.length ? Math.round((100 * rsum) / qs.length) : 0;
  $("tMastered").textContent = m;
  $("tLearning").textContent = l;
  $("tNew").textContent = n;
  $("tReady").textContent = ready + "%";
  $("pReady").textContent = ready + "%";
  // plan
  if (S.daily.date !== today()) S.daily = { date: today(), n: 0 };
  const capacity = Math.round((S.minutes || 30) * 2); // about 30 seconds per question
  dailyTarget = capacity;
  renderCalendar();
  if (S.exam) {
    const t0 = new Date();
    t0.setHours(0, 0, 0, 0);
    const days = Math.round((new Date(S.exam + "T00:00").getTime() - t0.getTime()) / DAY);
    if (days < 0) {
      $("pPlan").textContent = T("Your exam date has passed. Set a new one if you have another exam.");
      $("pTodayBar").style.width = "0";
    } else {
      const need = Math.max(10, Math.ceil(((n + l) * 3 + m * 0.5) / Math.max(1, days)));
      const target = Math.min(need, capacity);
      dailyTarget = target;
      $("pPlan").textContent =
        (days === 0
          ? T("Exam today. Keep it light: a short review, then rest.")
          : T(days > 1 ? "{n} days to go." : "{n} day to go.", { n: days })) +
        " " +
        T("Today: {d} of {t} questions.", { d: S.daily.n, t: target }) +
        (S.daily.n >= target ? " " + T("Target met, well done. Stopping here is fine.") : "") +
        (need > capacity && days > 0
          ? " " +
            T(
              "Covering everything would take about {n} a day, so your time goes to due and weak questions first.",
              { n: need },
            )
          : "");
      $("pTodayBar").style.width = Math.min(100, (100 * S.daily.n) / target) + "%";
    }
  } else {
    $("pPlan").textContent = T(
      "Today: {d} of {t} questions for your {m} minutes. Set your exam date for a plan that fits it.",
      { d: S.daily.n, t: capacity, m: S.minutes || 30 },
    );
    $("pTodayBar").style.width = Math.min(100, (100 * S.daily.n) / capacity) + "%";
  }
  if (qs.length) {
    const h = (S.history[S.deckId] ||= {});
    h[today()] = ready;
  }
  renderToday();
  renderTrend();
  renderMixups();
  renderMockLast();
  renderHome();
  // topics
  const box = $("topics");
  box.innerHTML = "";
  for (const t of topicList()) {
    const counts = [0, 0, 0, 0, 0, 0, 0];
    let tot = 0,
      rs = 0;
    qs.forEach((q, i) => {
      if (q.s !== t) return;
      tot++;
      const s = st[i];
      if (s) counts[s.b]++;
      rs += strength(s, now);
    });
    const row = document.createElement("label");
    row.className = "trow";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = topicOn(t);
    cb.addEventListener("change", () => {
      (S.topics[S.deckId] ||= {})[t] = cb.checked;
      save();
      renderPool();
      if (!cur || (cur.phase === "ask" && cur.tries === 0)) next();
    });
    const nm = document.createElement("span");
    nm.className = "name";
    nm.textContent = `${t} (${tot})`;
    const ts = topicState(t);
    const pc = document.createElement("span");
    pc.className = "chip " + ts.cls;
    pc.textContent = ts.label;
    pc.title = ts.evidence
      ? T(ts.evidence > 1 ? "{p}% readiness, based on {n} answers" : "{p}% readiness, based on {n} answer", {
          p: Math.round((100 * rs) / tot),
          n: ts.evidence,
        })
      : T("No answers yet");
    const bar = document.createElement("span");
    bar.className = "bar";
    for (let b = 6; b >= 0; b--) {
      if (!counts[b]) continue;
      const s = document.createElement("span");
      s.style.width = (100 * counts[b]) / tot + "%";
      s.style.background = boxColor(b);
      bar.appendChild(s);
    }
    row.append(cb, nm, pc, bar);
    box.appendChild(row);
  }
  renderPool();
}
function renderPool() {
  $("poolInfo").textContent = T("{n} in rotation", { n: pool().length });
}
function renderDecks() {
  const sel = $("deckSel");
  sel.innerHTML = "";
  renderSetList();
  lists().forEach((d) => {
    const o = document.createElement("option");
    o.value = d.id;
    o.textContent = d.builtin ? d.name : `${d.name} (${d.qs.length})`;
    sel.appendChild(o);
  });
  $("resetBtn").hidden = !lists().length;
  sel.value = S.deckId || "";
  $("delDeckBtn").hidden = !lists().length;
}
function renderAll() {
  renderDecks();
  renderSide();
  renderLib();
  renderHome();
}
$("examDate").addEventListener("change", (e) => {
  S.exam = e.target.value;
  save();
  renderSide();
});
$("deckSel").addEventListener("change", (e) => {
  S.deckId = e.target.value;
  recent = [];
  cur = null;
  save();
  renderAll();
  next();
});
function setAll(v) {
  const m = (S.topics[S.deckId] = {});
  topicList().forEach((t) => (m[t] = v));
  save();
  renderSide();
  next();
}
$("allBtn").addEventListener("click", () => setAll(true));
$("noneBtn").addEventListener("click", () => setAll(false));
$("weakBtn").addEventListener("click", () => {
  const qs = deck().qs,
    st = stats(),
    now = Date.now(),
    sc = {};
  topicList().forEach((t) => {
    let tot = 0,
      rs = 0;
    qs.forEach((q, i) => {
      if (q.s === t) {
        tot++;
        rs += strength(st[i], now);
      }
    });
    sc[t] = rs / tot;
  });
  const ts = topicList().sort((a, b) => sc[a] - sc[b]);
  const m = (S.topics[S.deckId] = {});
  ts.forEach((t, k) => (m[t] = k < 3));
  save();
  renderSide();
  next();
});
$("resetBtn").addEventListener("click", () => {
  $("resetRow").hidden = true;
  $("resetConfirm").hidden = false;
});
$("resetNo").addEventListener("click", () => {
  $("resetRow").hidden = false;
  $("resetConfirm").hidden = true;
});
$("resetYes").addEventListener("click", () => {
  S.stats[S.deckId] = {};
  recent = [];
  $("resetRow").hidden = false;
  $("resetConfirm").hidden = true;
  save();
  renderSide();
  next();
});
$("selMode").addEventListener("click", () => {
  SEL = new Set();
  $("selConfirm").hidden = true;
  renderSetList();
});
$("selCancel").addEventListener("click", () => {
  SEL = null;
  renderSetList();
});
$("selAll").addEventListener("click", () => {
  SEL = SEL.size === lists().length ? new Set() : new Set(lists().map((d) => d.id));
  renderSetList();
});
$("selDel").addEventListener("click", () => {
  const n = SEL.size;
  if (!n) return;
  $("selAsk").textContent =
    n === lists().length && n > 1
      ? T("Delete all {n} sets and their progress? This can't be undone.", { n })
      : T(
          n === 1
            ? "Delete this set and its progress? This can't be undone."
            : "Delete these {n} sets and their progress? This can't be undone.",
          { n },
        );
  $("selConfirm").hidden = false;
});
$("selNo").addEventListener("click", () => {
  $("selConfirm").hidden = true;
});
$("selYes").addEventListener("click", () => {
  const ids = [...SEL],
    n = ids.length;
  SEL = null;
  removeDecks(ids);
  toast(T(n === 1 ? "Deleted 1 set." : "Deleted {n} sets.", { n }));
  SFX.play("tap");
});
$("delDeckBtn").addEventListener("click", () => {
  const id = S.deckId;
  S.decks = S.decks.filter((d) => d.id !== id);
  delete S.stats[id];
  delete S.fixes[id];
  delete S.topics[id];
  fallbackDeck();
  cur = null;
  save();
  renderAll();
  next();
  go(lists().length ? "sets" : "home");
});

/* backup */
$("backupBtn").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify({ app: "aprecall", v: 2, S, LIB })], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `thelearner-backup-${today()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  $("backupMsg").className = "status ok";
  $("backupMsg").textContent = T("Backup downloaded. Open it with Restore on the other device.");
});
$("restoreFile").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (d.app !== "aprecall" || !d.S) throw 0;
    S = Object.assign(S, d.S);
    LIB = d.LIB || [];
    idfCache = null;
    save();
    saveLib();
    renderAll();
    next();
    $("backupMsg").className = "status ok";
    $("backupMsg").textContent = T("Progress restored.");
  } catch {
    $("backupMsg").className = "status err";
    $("backupMsg").textContent = T("That file isn't a TheLearner backup.");
  }
});

/* paste import */
function parseImport(text) {
  text = text.replace(/\r/g, "");
  let topic = "General";
  const out = [];
  let skipped = 0;
  for (const raw of text.split(/\n\s*\n/)) {
    const lines = raw
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    while (lines.length && lines[0].startsWith("#")) topic = lines.shift().replace(/^#+\s*/, "") || topic;
    if (!lines.length) continue;
    let ansVal = null;
    const ai = lines.findIndex((l) => /^answer\s*[:=-]/i.test(l));
    if (ai >= 0) {
      ansVal = lines[ai].replace(/^answer\s*[:=-]\s*/i, "").trim();
      lines.splice(ai, 1);
    }
    const q = lines.shift().replace(/^(q?\d+[\.\):]\s*)/i, "");
    const o = [],
      a = [];
    for (let l of lines) {
      let mark = false;
      if (/^\*/.test(l)) {
        mark = true;
        l = l.replace(/^\*\s*/, "");
      }
      l = l.replace(/^(\(?([a-h]|i{1,3}|iv|v|\d)[\.\)]|[-•])\s+/i, "");
      if (/^\*/.test(l)) {
        mark = true;
        l = l.replace(/^\*\s*/, "");
      }
      if (/(\*|\(correct\))$/i.test(l)) {
        mark = true;
        l = stripMark(l);
      }
      if (mark) a.push(o.length);
      o.push(l);
    }
    if (!a.length && ansVal) {
      const k = o.findIndex((v) => v.toLowerCase() === ansVal.toLowerCase());
      if (k >= 0) a.push(k);
      else if (/^[a-h]$/i.test(ansVal)) a.push(ansVal.toLowerCase().charCodeAt(0) - 97);
    }
    if (o.length < 2 || !a.length || a.some((x) => x >= o.length)) {
      skipped++;
      continue;
    }
    out.push({ s: topic, q, o, a });
  }
  return { qs: out, skipped };
}
$("impBtn").addEventListener("click", () => {
  const st = $("impStatus"),
    res = parseImport($("impText").value);
  if (!res.qs.length) {
    st.className = "status err";
    st.textContent = T(
      "No questions found. Mark each correct option with * and leave a blank line between questions.",
    );
    return;
  }
  const d = {
    id: "d" + Date.now().toString(36),
    name: $("impName").value.trim() || T("My list"),
    qs: res.qs,
  };
  S.decks.push(d);
  S.deckId = d.id;
  recent = [];
  cur = null;
  save();
  renderAll();
  next();
  st.className = "status ok";
  st.textContent =
    T("Added {n} questions.", { n: res.qs.length }) +
    (res.skipped ? " " + T("Skipped {n} with no correct answer marked.", { n: res.skipped }) : "");
  $("impText").value = "";
  afterNewSet();
});

/* ---------------- recognising known course material ---------------- */
// A 64-bit picture fingerprint (difference hash) that survives resizing and re-compression.
async function imgHash(blob) {
  try {
    const N = 16,
      S = 128;
    const bmp = await createImageBitmap(blob);
    const c = document.createElement("canvas");
    c.width = S;
    c.height = S;
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, S, S);
    g.imageSmoothingQuality = "high";
    g.drawImage(bmp, 0, 0, S, S);
    const px = g.getImageData(0, 0, S, S).data,
      gray = new Float32Array(S * S);
    for (let i = 0; i < S * S; i++)
      gray[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    const cell = (cx, cy) => {
      const x0 = Math.floor((cx * S) / (N + 1)),
        x1 = Math.floor(((cx + 1) * S) / (N + 1)),
        y0 = cy * (S / N),
        y1 = y0 + S / N;
      let s = 0,
        n = 0;
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) {
          s += gray[y * S + x];
          n++;
        }
      return s / n;
    };
    let bits = "";
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) bits += cell(x, y) > cell(x + 1, y) ? "1" : "0";
    return bits;
  } catch {
    return null;
  }
}
function hamming(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
  return d;
}
function matchDiagram(h) {
  const byKey = {};
  for (const [ref, key] of Object.entries(DIAG_HASHES)) {
    const d = hamming(h, ref);
    if (byKey[key] == null || d < byKey[key]) byKey[key] = d;
  }
  const ranked = Object.entries(byKey).sort((a, b) => a[1] - b[1]);
  if (!ranked.length) return null;
  const [best, bd] = ranked[0],
    second = ranked[1] ? ranked[1][1] : 256;
  return bd <= 40 && second - bd >= 20 ? best : null; // close to one diagram and clearly not the others
}
const norm = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
function recognise(files) {
  const keys = new Set();
  files.forEach((f) =>
    (f.hashes || []).forEach((h) => {
      const k = matchDiagram(h);
      if (k) keys.add(k);
    }),
  );
  const diagramQs = DIAG.qs.filter((q) => keys.has(q.dg));
  const text = norm(files.map((f) => f.text || "").join(" "));
  let bankQs = [];
  if (text.length > 2000) {
    const seen = new Set();
    bankQs = BANK.filter((q) => {
      const k = norm(q.q).slice(0, 70);
      if (k.length < 15 || seen.has(norm(q.q))) return false;
      const hit = text.includes(k);
      if (hit) seen.add(norm(q.q));
      return hit;
    });
    if (bankQs.length < 15) bankQs = [];
  }
  return { diagramQs, bankQs, diagrams: keys.size };
}

/* ---------------- reading files ---------------- */
const LIBS = {
  pdf: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",
  pdfw: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js",
  zip: "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js",
};
const loaded = {};
function loadScript(src) {
  return (loaded[src] ||= new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = res;
    s.onerror = () => {
      delete loaded[src];
      rej(new Error("lib"));
    };
    document.head.appendChild(s);
  }));
}
async function pdfLib() {
  await loadScript(LIBS.pdf);
  await loadScript(LIBS.pdfw);
  const L = window.pdfjsLib || window["pdfjs-dist/build/pdf"];
  L.GlobalWorkerOptions.workerSrc = LIBS.pdfw;
  return L;
}
function decode(s) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&amp;/g, "&");
}
function xmlText(xml, para, run) {
  if (!xml) return "";
  return xml
    .split("</" + para + ">")
    .map((p) => {
      let out = "";
      const re = new RegExp("<" + run + "(?:\\s[^>]*)?>([^<]*)</" + run + ">", "g");
      let m;
      while ((m = re.exec(p))) out += m[1];
      return decode(out).trim();
    })
    .filter(Boolean)
    .join("\n");
}
const num = (s) => Number.parseInt(s.slice(s.lastIndexOf("/") + 1).replace(/\D/g, ""), 10) || 0;
function canvasB64(c) {
  return c.toDataURL("image/jpeg", 0.82).split(",")[1];
}
async function shrink(blob) {
  try {
    const bmp = await createImageBitmap(blob);
    if (bmp.width < 160 || bmp.height < 160) return null;
    const sc = Math.min(1, 1200 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * sc);
    c.height = Math.round(bmp.height * sc);
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    return canvasB64(c);
  } catch {
    return null;
  }
}
async function readFile(f) {
  const ext = (f.name.split(".").pop() || "").toLowerCase();
  let text = "",
    imgs = [],
    hashes = [];
  if (["txt", "md", "csv"].includes(ext) || (f.type || "").startsWith("text/")) text = await f.text();
  else if (ext === "pdf") {
    const L = await pdfLib();
    const pdf = await L.getDocument({ data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false })
      .promise;
    const parts = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const tc = await (await pdf.getPage(p)).getTextContent();
      let s = "",
        lastY = null;
      for (const it of tc.items) {
        const y = it.transform ? it.transform[5] : null;
        if (lastY != null && y != null && Math.abs(y - lastY) > 2) s += "\n";
        s += it.str + (it.hasEOL ? "\n" : "");
        lastY = y;
      }
      parts.push(s);
    }
    text = parts.join("\n\f\n");
    if (text.replace(/\s/g, "").length < 200) {
      for (let p = 1; p <= Math.min(pdf.numPages, 12); p++) {
        const pg = await pdf.getPage(p);
        const vp = pg.getViewport({ scale: 1.3 });
        const c = document.createElement("canvas");
        c.width = vp.width;
        c.height = vp.height;
        await pg.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
        imgs.push(canvasB64(c));
      }
    }
  } else if (ext === "docx" || ext === "pptx") {
    await loadScript(LIBS.zip);
    const z = await JSZip.loadAsync(await f.arrayBuffer());
    if (ext === "docx") text = xmlText(await z.file("word/document.xml")?.async("string"), "w:p", "w:t");
    else {
      const slides = Object.keys(z.files)
        .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
        .sort((a, b) => num(a) - num(b));
      const out = [];
      for (const s of slides) {
        const t = xmlText(await z.file(s).async("string"), "a:p", "a:t");
        if (t) out.push("Slide " + num(s) + ":\n" + t);
      }
      text = out.join("\n\n");
    }
    const media = Object.keys(z.files).filter((n) => /\/media\/[^/]+\.(png|jpe?g|gif|webp|bmp)$/i.test(n));
    for (const mm of media.slice(0, 60)) {
      const b = await z.file(mm).async("blob");
      if (b.size < 8000) continue;
      const h = await imgHash(b);
      if (h) hashes.push(h);
      if (imgs.length < 24) {
        const s = await shrink(b);
        if (s) imgs.push(s);
      }
    }
  } else if (/^(png|jpe?g|webp|gif|bmp)$/.test(ext)) {
    const h = await imgHash(f);
    if (h) hashes.push(h);
    const s = await shrink(f);
    if (s) imgs.push(s);
  } else if (["doc", "ppt", "xls", "xlsx", "odt", "pages", "key"].includes(ext))
    throw new Error(T("Save this as .docx, .pptx or PDF first."));
  else throw new Error(T("This file type can't be read."));
  return {
    text: text
      .replace(/[ \t]+/g, " ")
      .replace(/(\p{L})[-\u00ad\u2010] ?\n\s*(\p{Ll})/gu, "$1$2")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
    imgs,
    hashes,
  };
}
/* split text into titled passages of a few sentences */
function toPassages(name, text) {
  const base = name.replace(/\.[^.]+$/, "");
  let title = base;
  const out = [];
  let buf = [];
  let titleNext = false;
  const flush = () => {
    const x = buf.join(" ").replace(/\s+/g, " ").trim();
    if (x.length > 60) out.push({ t: title, x });
    buf = [];
  };
  for (const raw of text.split("\n")) {
    const l = raw.trim();
    if (!l) continue;
    if (/^Slide \d+:$/.test(l)) {
      flush();
      titleNext = true;
      continue;
    }
    if (titleNext) {
      title = l.slice(0, 80);
      titleNext = false;
      continue;
    }
    const isHead =
      l.length < 70 &&
      l.split(/\s+/).length <= 8 &&
      !/[.,;:?!]$/.test(l) &&
      /^[\p{Lu}0-9]/u.test(l) &&
      !/^\d+$/.test(l);
    if (isHead) {
      if (buf.join(" ").length > 200) flush();
      title = l;
      continue;
    }
    buf.push(/[.!?:;]$/.test(l) ? l : l + (l.split(/\s+/).length > 3 ? "." : ""));
    if (buf.join(" ").length > 900) flush();
  }
  flush();
  return out;
}

/* ---------------- free question maker (no AI) ---------------- */
const TECH =
  /(ção|ções|são|sões|dade|dades|mento|mentos|ismo|ncia|ncias|gia|gias|tura|turas|agem|agens|itis|osis|ase|ases|cyte|cytes|blast|clast|ology|ism|ine|ines|one|ones|gen|ium|ia|um|us|ae|ary|oid|in|ins|ide|ides|ate|ates|rrhoea|emia|aemia|ion|ions|ole|oles|ule|ules|cle|cles|ix|ex|ax)$/;
const UNIT =
  /\b(\d+(?:\.\d+)?)\s*(%|ml|mL|L|litres?|mmHg|kg|g|mg|mcg|days?|weeks?|months?|years?|hours?|minutes?|°C|times|bones|pairs|chromosomes|cm|mm|beats|breaths)\b/;
const WEAK = new Set(
  "normal normally maximum minimum main mainly major minor high higher highest low lower lowest large larger small smaller long longer short shorter outer inner left right upper less fewer usually often mostly roughly around approximately about always never important common commonly different similar several various certain whole total level levels amount amounts number numbers form forms forming formed makes make made builds build lets cause causes caused lines covers carry carries carried helps help needed need needs found find gives give given takes take taken works work working allows allow increase increases decrease decreases reduce reduces produce produces involved inside outside first second third last next during instead therefore however because although where whereas thing things people person patient patients normal".split(
    " ",
  ),
);
const DET = new Set([
  "the",
  "a",
  "an",
  "of",
  "its",
  "their",
  "this",
  "these",
  "each",
  "your",
  "our",
  "his",
  "her",
  "called",
  "named",
  "termed",
  "as",
  "o",
  "os",
  "um",
  "uma",
  "do",
  "da",
  "dos",
  "das",
  "no",
  "na",
  "nos",
  "nas",
  "pelo",
  "pela",
  "chamado",
  "chamada",
  "denominado",
  "denominada",
]);
const WB = "(?<![\\p{L}\\d])",
  WE = "(?![\\p{L}\\d])"; /* word edges that understand accents */
function makeQuestions(files, N) {
  const passages = [];
  files.forEach((f) => f.passages.forEach((p, k) => passages.push({ f, k, p })));
  const freq = new Map(),
    disp = new Map(),
    titleOf = new Map(),
    noun = new Set();
  const ok1 = (w) =>
    w.length >= 4 &&
    !STOP.has(w) &&
    !WEAK.has(w) &&
    !/(ly|mente)$/.test(w) &&
    !/^\d/.test(w) &&
    !/-$/.test(w);
  const termsIn = (s) => {
    const ws = s.match(/\p{L}[\p{L}\-']*/gu) || [];
    const out = [];
    for (let k = 0; k < ws.length; k++) {
      const a = ws[k].toLowerCase();
      if (!ok1(a)) continue;
      out.push([a, ws[k], k, ws]);
      const b = ws[k + 1];
      if (b) {
        const lb = b.toLowerCase();
        if (ok1(lb)) out.push([a + " " + lb, ws[k] + " " + b, k, ws]);
      }
    }
    return out;
  };
  passages.forEach(({ p }) => {
    const ws = p.x.match(/\p{L}[\p{L}\-']*/gu) || [];
    for (let k = 0; k < ws.length - 1; k++) {
      if (DET.has(ws[k].toLowerCase())) {
        const a = ws[k + 1].toLowerCase();
        if (ok1(a)) {
          noun.add(a);
          const b = ws[k + 2];
          if (b && ok1(b.toLowerCase())) noun.add(a + " " + b.toLowerCase());
        }
      }
    }
    const seen = new Set();
    termsIn(p.x).forEach(([t, d]) => {
      freq.set(t, (freq.get(t) || 0) + 1);
      if (!disp.has(t)) disp.set(t, d);
      if (!seen.has(t)) {
        seen.add(t);
        titleOf.set(t, p.t);
      }
    });
  });
  const isTerm = (t) => {
    const multi = t.includes(" ");
    if (multi) return noun.has(t) && (freq.get(t) || 0) >= 2;
    return noun.has(t) || (TECH.test(t) && t.length >= 6);
  };
  const vocab = [...freq.keys()].filter(isTerm);
  const cands = [];
  passages.forEach(({ f, k, p }) => {
    p.x.split(/(?<=[.!?])\s+/).forEach((s) => {
      const wc = s.split(/\s+/).length;
      if (wc < 6 || wc > 40) return;
      const low = s.toLowerCase();
      let nm = s.match(UNIT);
      if (nm && /[\d\-–]$/.test(s.slice(0, nm.index))) nm = null;
      let best = null;
      for (const [t] of termsIn(s)) {
        if (!isTerm(t)) continue;
        const fq = freq.get(t) || 0;
        let sc =
          (fq >= 2 && fq <= 25 ? 2 : 0.8) +
          Math.min(2, t.length / 7) +
          (TECH.test(t) ? 1.2 : 0) +
          (t.includes(" ") ? 1.5 : 0) +
          (noun.has(t) ? 1 : 0);
        if (new RegExp(WB + reEsc(t) + WE + " (is|are|was|were|é|são)" + WE, "u").test(low)) sc += 2.5;
        if (
          new RegExp(
            "(called|known as|termed|referred to as|named|chamad[oa]s?|conhecid[oa]s? como|denominad[oa]s?) (the |an? |de |o |a )?" +
              reEsc(t) +
              WE,
            "u",
          ).test(low)
        )
          sc += 3;
        if (!best || sc > best.sc) best = { t, sc };
      }
      if (best) {
        const longer = termsIn(s).find(([t]) => t !== best.t && t.startsWith(best.t + " ") && isTerm(t));
        if (longer) best.t = longer[0];
      }
      if (nm && (!best || best.sc < 5)) {
        const n = Number.parseFloat(nm[1]),
          unit = nm[2];
        const fmt = (v) =>
          (Number.isInteger(n) ? Math.round(v) : Math.round(v * 10) / 10) + (unit === "%" ? "%" : " " + unit);
        const alts = [
          ...new Set(
            [
              n * 2,
              n / 2,
              n + (n >= 10 ? Math.round(n * 0.4) : 2),
              Math.max(0, n - (n >= 10 ? Math.round(n * 0.3) : 1)),
            ].map(fmt),
          ),
        ]
          .filter((v) => v !== fmt(n))
          .slice(0, 3);
        if (alts.length === 3 && n > 0)
          cands.push({
            q: s.replace(nm[0], "_____"),
            o: [fmt(n), ...alts],
            sc: 5,
            src: { f: f.id, k },
            title: p.t,
            ans: nm[0],
          });
        return;
      }
      if (!best || best.sc < 3.5) return;
      const t = best.t,
        nw = t.split(" ").length,
        end = t.slice(-3);
      const pool = vocab.filter(
        (v) =>
          v !== t &&
          v.split(" ").length === nw &&
          !low.includes(v) &&
          !v.includes(t) &&
          !t.includes(v) &&
          stem(v.split(" ").pop()) !== stem(t.split(" ").pop()),
      );
      const scored = pool
        .map((v) => ({
          v,
          sc:
            (v.slice(-3) === end ? 2 : 0) +
            (TECH.test(v) === TECH.test(t) ? 1 : 0) +
            (titleOf.get(v) === p.t ? 1.5 : 0) +
            (Math.abs(v.length - t.length) < 4 ? 0.8 : 0) +
            (/s$/.test(v) === /s$/.test(t) ? 1.5 : -1) +
            (freq.get(v) >= 2 ? 1 : 0) +
            rand() * 1.2,
        }))
        .sort((a, b) => b.sc - a.sc);
      const ds = [];
      for (const x of scored) {
        if (ds.some((d) => stem(d) === stem(x.v) || d.includes(x.v) || x.v.includes(d))) continue;
        ds.push(x.v);
        if (ds.length === 3) break;
      }
      if (ds.length < 3) return;
      const re = new RegExp(WB + reEsc(t).replace(/ /g, "\\s+") + WE, "iu");
      const m = s.match(re);
      if (!m) return;
      const atStart = s.trim().toLowerCase().startsWith(m[0].toLowerCase());
      const fmtOpt = (v) => (atStart ? v.charAt(0).toUpperCase() + v.slice(1) : v);
      cands.push({
        q: s.replace(re, "_____"),
        o: [fmtOpt(m[0]), ...ds.map((d) => fmtOpt(d))],
        sc: best.sc,
        src: { f: f.id, k },
        title: p.t,
        ans: t,
      });
    });
  });
  const byP = new Map();
  cands
    .sort((a, b) => b.sc - a.sc)
    .forEach((c) => {
      const key = c.src.f + "/" + c.src.k;
      if (!byP.has(key)) byP.set(key, []);
      byP.get(key).push(c);
    });
  const lists = [...byP.values()],
    out = [],
    ansCount = {},
    seenQ = new Set();
  while (out.length < N && lists.some((l) => l.length)) {
    for (const l of lists) {
      while (l.length) {
        const c = l.shift();
        const a = c.ans.toLowerCase();
        if ((ansCount[a] || 0) >= 2 || seenQ.has(c.q)) continue;
        seenQ.add(c.q);
        ansCount[a] = (ansCount[a] || 0) + 1;
        out.push(c);
        break;
      }
      if (out.length >= N) break;
    }
  }
  return out.map((c) => ({
    s: (c.title || T("Notes")).slice(0, 40),
    q: T("Fill the gap:") + " " + c.q,
    o: c.o.map((x) => x.trim()),
    a: [0],
    src: c.src,
    e: c.q.replace("_____", c.o[0]),
  }));
}

/* ---------------- AI question maker (optional, server key) ---------------- */
let AI = { on: false, needsCode: false };
async function checkAI() {
  try {
    const r = await fetch("/api/status", { cache: "no-store" });
    if (!r.ok) throw 0;
    const d = await r.json();
    AI.on = !!d.ai;
    AI.needsCode = !!d.needsCode;
  } catch {
    AI.on = false;
  }
  $("aiRow").hidden = !AI.on;
  $("codeRow").hidden = !(AI.on && AI.needsCode);
  try {
    $("aiCode").value = localStorage.getItem("aprecall.code") || "";
  } catch {
    /* optional step: ignore and carry on */
  }
}
function splitText(text, parts) {
  const paras = text.split(/\n\n/);
  const target = Math.ceil(text.length / parts);
  const out = [];
  let buf = "";
  for (const p of paras) {
    if (buf && buf.length + p.length > target && out.length < parts - 1) {
      out.push(buf);
      buf = "";
    }
    buf += (buf ? "\n\n" : "") + p;
  }
  if (buf) out.push(buf);
  return out.map((c) => c.slice(0, 30000));
}
function spread(total, n) {
  const b = Math.floor(total / n),
    r = total % n;
  return Array.from({ length: n }, (_, k) => b + (k < r ? 1 : 0));
}
async function aiCall(body, signal) {
  const code = $("aiCode").value.trim();
  try {
    localStorage.setItem("aprecall.code", code);
  } catch {
    /* optional step: ignore and carry on */
  }
  const r = await fetch("/api/generate", {
    method: "POST",
    headers: { "content-type": "application/json", "x-tl": "1" },
    credentials: "same-origin",
    body: JSON.stringify(Object.assign({ code }, body)),
    signal,
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "The AI request failed.");
  return d;
}
function cleanAI(raw) {
  const arr = raw && Array.isArray(raw.questions) ? raw.questions : [];
  const out = [];
  for (const x of arr) {
    if (!x || typeof x.q !== "string" || !Array.isArray(x.options)) continue;
    const o = x.options.map((v) => String(v).trim()).filter(Boolean);
    if (o.length < 3 || o.length > 6 || new Set(o.map((v) => v.toLowerCase())).size !== o.length) continue;
    const a = +x.answer;
    if (!Number.isInteger(a) || a < 0 || a >= o.length) continue;
    out.push({
      s: String(x.topic || "General").slice(0, 40),
      q: x.q.trim(),
      o,
      a: [a],
      e: x.why ? String(x.why) : undefined,
      h: x.hint ? String(x.hint) : undefined,
    });
  }
  return out;
}

/* ---------------- upload + make questions UI ---------------- */
let pending = [],
  running = false,
  ctl = null;
function renderLib() {
  const box = $("libFiles");
  box.innerHTML = "";
  LIB.forEach((f) => {
    const d = document.createElement("div");
    d.innerHTML = `<span title="${esc(f.name)}">${esc(f.name)}</span><span class="meta">${T("{n} sections", { n: f.passages.length })}</span>`;
    const x = document.createElement("button");
    x.textContent = "×";
    x.title = T("Remove from library");
    x.setAttribute("aria-label", T("Remove {f}", { f: f.name }));
    x.addEventListener("click", () => {
      LIB = LIB.filter((y) => y.id !== f.id);
      idfCache = null;
      saveLib();
      pending = pending.filter((p) => p.id !== f.id);
      renderLib();
    });
    d.appendChild(x);
    box.appendChild(d);
  });
  pending
    .filter((p) => p.error)
    .forEach((p) => {
      const d = document.createElement("div");
      d.innerHTML = `<span>${esc(p.name)}</span><span class="meta" style="color:var(--bad)">${T("not read")}</span><span></span>`;
      d.title = p.error;
      box.appendChild(d);
    });
  $("genOpts").hidden = running || !pending.some((p) => !p.error);
}
async function takeFiles(list) {
  if (running || !list.length) return;
  pending = [];
  const msg = $("genMsg");
  msg.className = "status";
  msg.textContent = T("Reading…");
  for (const f of list) {
    try {
      const r = await readFile(f);
      const passages = toPassages(f.name, r.text);
      const entry = {
        id: "f" + Date.now().toString(36) + rand().toString(36).slice(2, 6),
        name: f.name,
        passages,
      };
      if (passages.length) {
        LIB.push(entry);
        idfCache = null;
      }
      pending.push(Object.assign({ imgs: r.imgs, text: r.text, hashes: r.hashes }, entry));
      if (!passages.length && !r.imgs.length && !r.hashes.length)
        pending[pending.length - 1].error = T("No readable text found.");
    } catch (e) {
      pending.push({
        name: f.name,
        error:
          e.message === "lib"
            ? T("Couldn't load the file reader. Check your connection.")
            : e.message || T("Couldn't read this file."),
      });
    }
    renderLib();
  }
  const stored = saveLib();
  const ok = pending.filter((p) => !p.error),
    errs = pending.filter((p) => p.error);
  const noText = ok.filter((p) => !p.passages.length && p.imgs.length);
  msg.className = errs.length ? "status err" : "status ok";
  msg.textContent =
    (ok.length
      ? T(
          ok.length > 1
            ? "Added to your library. Panorama hints will now quote these files."
            : "Added to your library. Panorama hints will now quote this file.",
        )
      : "") +
    (errs.length ? " " + errs.map((p) => p.name + ": " + p.error).join(" ") : "") +
    (noText.length && !AI.on
      ? " " + T("Pictures and scanned pages need the AI option to become questions.")
      : "") +
    (stored ? "" : " " + T("(Too big to keep after closing the page.)"));
  if (ok[0] && !$("genName").value)
    $("genName").value = ok[0].name
      .replace(/\.[^.]+$/, "")
      .replace(/^[0-9a-f]{6,}[-_ ]+/i, "")
      .replace(/[_-]+/g, " ")
      .trim();
  renderLib();
}
$("genFile").addEventListener("change", (e) => {
  takeFiles([...e.target.files]).catch(noop);
  e.target.value = "";
});
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) =>
  drop.addEventListener(ev, (e) => {
    e.preventDefault();
    drop.classList.add("over");
  }),
);
["dragleave", "drop"].forEach((ev) =>
  drop.addEventListener(ev, (e) => {
    e.preventDefault();
    drop.classList.remove("over");
  }),
);
drop.addEventListener("drop", (e) => takeFiles([...e.dataTransfer.files]));
$("genStop").addEventListener("click", () => {
  if (ctl) ctl.abort();
});

/* ---------------- AI web research (signed-in, 5 a day) ---------------- */
const RS = { enabled: false, left: null, limit: 5, busy: false };
function renderSources(d) {
  const list = (d && Array.isArray(d.sources) ? d.sources : []).filter((s) =>
    /^https:\/\//.test(s.url || ""),
  );
  $("srcBox").hidden = !list.length;
  const ul = $("srcList");
  ul.innerHTML = "";
  list.forEach((s) => {
    const li = document.createElement("li"),
      a = document.createElement("a");
    a.href = s.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = s.title || s.url;
    li.appendChild(a);
    ul.appendChild(li);
  });
}
async function refreshResearch() {
  $("aiCard").hidden = !RS.enabled;
  if (!RS.enabled) return;
  $("aiGuest").hidden = !!ACC.user;
  $("aiForm").hidden = !ACC.user;
  if (!ACC.user) {
    $("aiLeft").textContent = "";
    return;
  }
  try {
    const d = await api("/api/research");
    RS.left = d.left;
    RS.limit = d.limit;
  } catch {
    RS.left = null;
  }
  paintResearch();
}
function paintResearch() {
  $("aiLeft").textContent =
    RS.left == null ? "" : T("{l} of {n} AI searches left today.", { l: RS.left, n: RS.limit });
  $("aiGo").disabled = RS.busy || RS.left === 0;
}
async function runResearch() {
  const prompt = $("aiPrompt").value.trim(),
    msg = $("aiMsg");
  if (prompt.length < 3) {
    msg.className = "status err";
    msg.textContent = T("Write what you want to study.");
    $("aiPrompt").focus();
    return;
  }
  const links = readLinks();
  if (links.bad) {
    msg.className = "status err";
    msg.textContent = T(links.bad);
    $("aiLinksBox").open = true;
    $("aiLinks").focus();
    return;
  }
  RS.busy = true;
  paintResearch();
  msg.className = "status busy";
  const steps = [
    links.list.length ? "Opening your links…" : "Reading Wikipedia…",
    "Picking the key facts…",
    "Writing the questions…",
    "Writing hints for each question…",
    "Almost ready…",
  ];
  let st = 0;
  msg.textContent = T(steps[0]);
  const ticker = setInterval(() => {
    st = Math.min(st + 1, steps.length - 1);
    msg.textContent = T(steps[st]);
  }, 7000);
  try {
    const d = await api("/api/research", {
      method: "POST",
      body: { prompt, n: +$("aiN").value, lang: LANG, links: links.list },
    });
    RS.left = d.left;
    const name = d.title || prompt.slice(0, 60),
      deckId = "a" + Date.now().toString(36);
    const qs = d.questions.map((q) => ({
      s: q.topic || name,
      q: q.q,
      o: q.options,
      a: [q.answer],
      h: q.hint || undefined,
      e: q.why || undefined,
    }));
    if (d.notes && d.notes.length) {
      const text = d.notes.join("\n\n");
      const entry = {
        id: "r" + Date.now().toString(36),
        name: "IA · " + name,
        passages: toPassages(name, text),
      };
      if (entry.passages.length) {
        LIB.push(entry);
        idfCache = null;
        saveLib();
        renderLib();
      }
    }
    S.decks.push({ id: deckId, name, kind: "ai", qs, sources: d.sources || [] });
    S.deckId = deckId;
    recent = [];
    cur = null;
    save();
    $("aiPrompt").value = "";
    $("aiLinks").value = "";
    paintLinkCount();
    msg.className = "status ok";
    msg.textContent = T("{n} questions ready from the web.", { n: qs.length });
    renderAll();
    next();
    go("set");
    toast(T("{n} questions ready from the web.", { n: qs.length }));
    confetti(90);
    SFX.play("level");
  } catch (e) {
    msg.className = "status err";
    msg.textContent = T(e.message || "Something went wrong. Try again.");
    if (e.status === 429) RS.left = 0;
  }
  clearInterval(ticker);
  RS.busy = false;
  paintResearch();
}
$("aiGo").addEventListener("click", runResearch);
function readLinks() {
  const lines = $("aiLinks")
    .value.split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const list = [];
  for (const s of lines) {
    let u;
    try {
      u = new URL(/^https?:\/\//i.test(s) ? s : "https://" + s);
    } catch {
      return { list, bad: "One of the links isn't a valid web address." };
    }
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes("."))
      return { list, bad: "Only public web links (https://…) can be used." };
    if (!list.includes(u.href)) list.push(u.href);
  }
  if (list.length > 3) return { list, bad: "Use at most 3 links." };
  return { list };
}
function paintLinkCount() {
  const r = readLinks(),
    el = $("aiLinkCount"),
    n = r.list.length;
  el.classList.toggle("err", !!r.bad);
  el.classList.toggle("ok", !r.bad && n > 0);
  let txt = "";
  if (r.bad) txt = T(r.bad);
  else if (n === 1) txt = T("1 link: the AI reads only this page.");
  else if (n > 1) txt = T("{n} links: the AI reads only these pages.", { n });
  el.textContent = txt;
}
$("aiLinks").addEventListener("input", paintLinkCount);
$("aiSignIn").addEventListener("click", () => showAuth());

/* ---------------- study a topic from the web (Wikipedia, free) ---------------- */
const WIKI_CUT =
  /^(refer[êe]ncias|notas|liga[çc][õo]es externas|ver tamb[ée]m|bibliografia|leitura (adicional|complementar)|fontes|references|notes|external links|see also|bibliography|further reading|sources|citations)$/i;
async function wikiGet(lang, params) {
  const u =
    `https://${lang}.wikipedia.org/w/api.php?` +
    new URLSearchParams(Object.assign({ format: "json", formatversion: "2", origin: "*" }, params));
  const r = await fetch(u);
  if (!r.ok) throw new Error("http " + r.status);
  return r.json();
}
function wikiText(raw) {
  const out = [];
  for (const line of String(raw || "").split("\n")) {
    const tl = line.trim();
    if (tl.length > 2 && tl.startsWith("=") && tl.endsWith("=")) {
      const h = trimEndChars(tl.replace(/^=+/, ""), "= ").trim();
      if (WIKI_CUT.test(h)) break;
      out.push("", h);
      continue;
    }
    out.push(line);
  }
  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
async function webSearch() {
  const q = $("webQ").value.trim(),
    msg = $("webMsg"),
    box = $("webRes");
  if (!q) {
    $("webQ").focus();
    return;
  }
  msg.className = "status";
  msg.textContent = T("Searching…");
  box.innerHTML = "";
  $("webUseRow").hidden = true;
  try {
    const lang = $("webLang").value,
      j = await wikiGet(lang, { action: "query", list: "search", srsearch: q, srlimit: "6" });
    const hits = (j.query && j.query.search) || [];
    if (!hits.length) {
      msg.className = "status err";
      msg.textContent = T("Nothing found. Try other words, or switch the language.");
      return;
    }
    msg.textContent = T("Tick the articles you want to study, then add them.");
    hits.forEach((h, k) => {
      const snip =
        new DOMParser().parseFromString(String(h.snippet || ""), "text/html").body.textContent || "";
      const l = document.createElement("label");
      l.className = "check webhit";
      l.innerHTML = `<input type="checkbox" ${k < 2 ? "checked" : ""} data-title="${esc(h.title)}"><span><b>${esc(h.title)}</b><small>${esc(snip)}…</small></span>`;
      box.appendChild(l);
    });
    box.dataset.lang = lang;
    $("webUseRow").hidden = false;
  } catch {
    msg.className = "status err";
    msg.textContent = T("Couldn't reach Wikipedia. Check your connection and try again.");
  }
}
async function webUse() {
  const titles = [...document.querySelectorAll("#webRes input:checked")].map((x) => x.dataset.title),
    lang = $("webRes").dataset.lang || "pt",
    msg = $("webMsg");
  if (!titles.length) {
    msg.className = "status err";
    msg.textContent = T("Tick at least one article.");
    return;
  }
  msg.className = "status";
  msg.textContent = T("Reading {n} articles…", { n: titles.length });
  $("webUse").disabled = true;
  let added = 0;
  for (const title of titles) {
    try {
      const j = await wikiGet(lang, {
        action: "query",
        prop: "extracts",
        explaintext: "1",
        exsectionformat: "wiki",
        redirects: "1",
        titles: title,
      });
      const pg = ((j.query && j.query.pages) || [])[0];
      const text = wikiText(pg && pg.extract);
      if (text.length < 300) continue;
      const name = "Wikipedia · " + (pg.title || title);
      const passages = toPassages(name, text).map((p) =>
        Object.assign(p, { t: p.t.replace(/^Wikipedia · /, "") }),
      );
      if (!passages.length) continue;
      LIB = LIB.filter((f) => f.name !== name);
      const entry = {
        id: "w" + Date.now().toString(36) + rand().toString(36).slice(2, 6),
        name,
        passages,
        url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent((pg.title || title).replace(/ /g, "_"))}`,
      };
      LIB.push(entry);
      idfCache = null;
      pending.push(Object.assign({ imgs: [], text, hashes: [] }, entry));
      added++;
    } catch {
      /* optional step: ignore and carry on */
    }
  }
  saveLib();
  $("webUse").disabled = false;
  if (!added) {
    msg.className = "status err";
    msg.textContent = T("Couldn't read those articles. Try others.");
    return;
  }
  if (!$("genName").value) $("genName").value = $("webQ").value.trim();
  $("webRes").innerHTML = "";
  $("webUseRow").hidden = true;
  msg.className = "status ok";
  msg.textContent = T(
    added > 1
      ? "Added {n} articles. Now choose how many questions and tap Make questions."
      : "Added the article. Now choose how many questions and tap Make questions.",
    { n: added },
  );
  renderLib();
  $("genOpts").scrollIntoView({ behavior: "smooth", block: "center" });
}
$("webGo").addEventListener("click", webSearch);
$("webQ").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    webSearch().catch(noop);
  }
});
$("webUse").addEventListener("click", webUse);
$("webLang").value = LANG === "pt" ? "pt" : "en";

/* ---------------- past exam upload ---------------- */
const PV = { paper: null, parsed: null, key: null, secs: [], secsFor: null, secPick: null };
function provaDuration(text) {
  // "Você terá 02 (duas) horas e 30 (trinta) minutos" → 150
  const s = pvNorm(String(text).slice(0, 8000)).replace(/\([a-z ]+\)/g, " ");
  const m =
    s.match(
      /(?:durac[aã]o (?:da prova|total)?|tera|dispora|dispoe)[^.]{0,40}?(\d{1,2})\s*h(?:oras?)?(?:\s*e\s*(\d{1,2})\s*min)?/,
    ) || s.match(/(\d{1,2})\s*horas?\s*e\s*(\d{1,2})\s*minutos/);
  if (!m) return 0;
  const v = +m[1] * 60 + +(m[2] || 0);
  return v >= 30 && v <= 600 ? v : 0;
}
function provaSecs() {
  const kt = provaKeyText();
  if (PV.secsFor !== kt) {
    PV.secsFor = kt;
    PV.secs = gabSections(kt);
    PV.secPick = null;
  }
  if (PV.secs.length >= 2 && PV.secPick == null && PV.parsed)
    PV.secPick = bestSection(PV.secs, PV.paper.text, Math.max(...PV.parsed.qs.map((q) => q.n)));
  return PV.secs.length >= 2 ? PV.secs : [];
}
function provaKey() {
  const s = provaSecs();
  return s.length ? { map: s[PV.secPick || 0].map, multi: false } : parseGabarito(provaKeyText());
}
function provaKeyText() {
  return $("gabText").value.trim() || (PV.key && PV.key.text) || (PV.parsed && PV.parsed.key) || "";
}
/* a chosen file: its name on one line (cut with "…", full name on hover), then what was found in it */
function fileInfo(el, name, meta, ok) {
  el.textContent = "";
  el.classList.add("finfo");
  const f = document.createElement("span");
  f.className = "fname";
  f.textContent = name;
  f.title = name;
  const m = document.createElement("span");
  m.className = "fmeta" + (ok ? " ok" : "");
  m.textContent = meta;
  el.append(f, m);
  if (!REDUCED.matches) {
    try {
      el.animate(
        [
          { opacity: 0, transform: "translateY(4px) scale(.98)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 460, easing: springEase() },
      );
    } catch {
      /* no animation */
    }
  }
}
function plainInfo(el, text) {
  el.classList.remove("finfo");
  el.textContent = text;
}
function renderProva() {
  const p = PV.parsed,
    n = p ? p.qs.length : 0;
  $("provaDrop").classList.toggle("done", n >= 3);
  if (PV.paper)
    fileInfo(
      $("provaPaperInfo"),
      PV.paper.name,
      PV.paper.error || T(n === 1 ? "{n} question found" : "{n} questions found", { n }),
      !PV.paper.error && n >= 3,
    );
  else plainInfo($("provaPaperInfo"), ".pdf .docx .txt");
  const secs = provaSecs(),
    g = provaKey(),
    gn = g.map.size;
  $("gabSecRow").hidden = !secs.length;
  if (secs.length) {
    const sel = $("gabSec");
    if (sel.dataset.for !== PV.secsFor) {
      sel.innerHTML = secs
        .map((s, k) => `<option value="${k}">${esc(s.name)} (${s.map.size})</option>`)
        .join("");
      sel.dataset.for = PV.secsFor;
    }
    sel.value = String(PV.secPick || 0);
  }
  $("gabDrop").classList.toggle("done", gn > 0);
  const keyEl = $("provaKeyInfo");
  if (PV.key && !$("gabText").value.trim())
    fileInfo(
      keyEl,
      PV.key.name,
      secs.length
        ? T("The key covers {n} jobs. I picked the one that matches this exam: check it below.", {
            n: secs.length,
          })
        : PV.key.error || T(gn === 1 ? "{n} answer found" : "{n} answers found", { n: gn }),
      !PV.key.error && gn > 0,
    );
  else if ($("gabText").value.trim()) plainInfo(keyEl, T("Pasted answer key: {n} answers.", { n: gn }));
  else if (p && p.key && gn)
    plainInfo(keyEl, T("Answer key found at the end of the exam file ({n} answers).", { n: gn }));
  else plainInfo(keyEl, T(".pdf .docx .txt · skip it if the key is at the end of the exam file"));
  $("provaOpts").hidden = n < 3;
}
async function takeProva(f, which) {
  if (!f) return;
  const msg = $("provaMsg");
  msg.className = "status";
  msg.textContent = T("Reading…");
  try {
    const r = await readFile(f);
    if (which === "paper") {
      PV.paper = { name: f.name, text: r.text };
      PV.parsed = parseProva(r.text);
      const mcq = parseMCQ(r.text); // question lists with i–iv options read better this way
      if (mcq.length > PV.parsed.qs.length * 1.3)
        PV.parsed.qs = mcq.map((q, k) => Object.assign({}, q, { n: k + 1, keep: 1 }));
      if (PV.parsed.qs.length < 3) {
        PV.paper.error = T("no numbered questions found");
        msg.className = "status err";
        msg.textContent = T(
          "I couldn't find numbered questions in this file. If it's a scanned exam (a photo of the pages), it has no text to read. Try the PDF from the exam board's website.",
        );
      } else {
        msg.textContent = "";
        $("provaName").value = f.name
          .replace(/\.[^.]+$/, "")
          .replace(/^[0-9a-f]{6,}[-_ ]+/i, "")
          .replace(/[_-]+/g, " ")
          .trim();
        const ce = PV.parsed.qs.filter((q) => q.ce).length > PV.parsed.qs.length / 2;
        $("provaPen").checked = ce;
        $("provaMin").value =
          provaDuration(r.text) || Math.max(30, Math.round((PV.parsed.qs.length * (ce ? 1.5 : 3)) / 30) * 30);
      }
    } else {
      PV.key = { name: f.name, text: r.text };
      msg.textContent = "";
      if (!parseGabarito(r.text).map.size) {
        PV.key.error = T("no answers found");
        msg.className = "status err";
        msg.textContent = T(
          "I couldn't read answers in this file. Paste the answer key instead, like 1-C 2-A 3-E.",
        );
      }
    }
  } catch (e) {
    const err =
      e.message === "lib"
        ? T("Couldn't load the file reader. Check your connection.")
        : e.message || T("Couldn't read this file.");
    if (which === "paper") {
      PV.paper = { name: f.name, error: err };
      PV.parsed = null;
    } else PV.key = { name: f.name, error: err };
    msg.className = "status err";
    msg.textContent = f.name + ": " + err;
  }
  renderProva();
}
$("provaFile").addEventListener("change", (e) => {
  takeProva(e.target.files[0], "paper").catch(noop);
  e.target.value = "";
});
$("gabFile").addEventListener("change", (e) => {
  takeProva(e.target.files[0], "key").catch(noop);
  e.target.value = "";
});
[
  ["provaDrop", "paper"],
  ["gabDrop", "key"],
].forEach(([id, w]) => {
  const el = $(id);
  ["dragenter", "dragover"].forEach((ev) =>
    el.addEventListener(ev, (e) => {
      e.preventDefault();
      el.classList.add("over");
    }),
  );
  ["dragleave", "drop"].forEach((ev) =>
    el.addEventListener(ev, (e) => {
      e.preventDefault();
      el.classList.remove("over");
    }),
  );
  el.addEventListener("drop", (e) => takeProva(e.dataTransfer.files[0], w));
});
$("gabText").addEventListener("input", () => renderProva());
$("gabSec").addEventListener("change", (e) => {
  PV.secPick = +e.target.value;
  renderProva();
});
$("provaBtn").addEventListener("click", () => {
  const p = PV.parsed;
  if (!p || p.qs.length < 3) return;
  const g = provaKey(),
    ap = applyGabarito(p.qs, g),
    msg = $("provaMsg");
  if (!ap.qs.length) {
    msg.className = "status err";
    msg.textContent = T(
      "Every question was marked as cancelled in the answer key. Check that the key belongs to this exam.",
    );
    return;
  }
  const d = {
    id: "p" + Date.now().toString(36),
    name: $("provaName").value.trim() || T("Past exam"),
    kind: "exam",
    minutes: Math.max(5, +$("provaMin").value || 240),
    penalty: $("provaPen").checked,
    qs: ap.qs.map((q) => {
      const c = Object.assign({}, q);
      if (!c.nokey) delete c.nokey;
      if (!c.s) c.s = T("Exam");
      return c;
    }),
  };
  S.decks.push(d);
  S.deckId = d.id;
  recent = [];
  cur = null;
  save();
  const bits = [T("Exam ready: {n} questions.", { n: ap.qs.length })];
  if (ap.keyed) bits.push(T("{k} marked with the answer key.", { k: ap.keyed }));
  if (ap.voided)
    bits.push(
      T(ap.voided === 1 ? "1 cancelled question was left out." : "{v} cancelled questions were left out.", {
        v: ap.voided,
      }),
    );
  if (ap.missing)
    bits.push(
      T(
        g.map.size
          ? "{m} questions have no answer in the key: the first time you answer each one, you confirm it against your notes."
          : "No answer key found: the first time you answer each question, you confirm it against your notes.",
        { m: ap.missing },
      ),
    );
  if (g.multi)
    bits.push(
      T(
        "The key seems to have more than one version of the exam. I used the first answer for each number, so check that it matches your paper.",
      ),
    );
  msg.className = "status ok";
  msg.textContent = bits.join(" ");
  PV.paper = PV.parsed = PV.key = null;
  PV.secsFor = null;
  $("gabSec").dataset.for = "";
  $("gabText").value = "";
  renderProva();
  $("provaOpts").hidden = true;
  renderAll();
  next();
  go("set");
  toast(bits.slice(0, 3).join(" "));
  confetti(90);
  SFX.play("level");
});
$("genBtn").addEventListener("click", async () => {
  const files = pending.filter((p) => !p.error);
  if (!files.length || running) return;
  const N = +$("genCount").value,
    msg = $("genMsg");
  const name = $("genName").value.trim() || T("My notes");
  const d = { id: "g" + Date.now().toString(36), name, qs: [] };
  const useAI = AI.on && $("useAI").checked;
  const rec = recognise(files);
  const allText = files.map((f) => f.text || "").join("\n\n");
  let found = parseMCQ(allText);
  if (found.length < 5) found = parseImport(allText).qs;
  if (!rec.diagramQs.length && found.length >= 5) {
    d.qs = found;
    S.decks.push(d);
    S.deckId = d.id;
    recent = [];
    cur = null;
    save();
    renderAll();
    next();
    const nk = found.filter((q) => !q.a.length).length;
    msg.className = "status ok";
    msg.textContent = nk
      ? T(
          "Found {n} questions in your file. It has no answer key, so the first time you answer each one, check your notes and tell me if you were right. After that I mark it for you.",
          { n: found.length },
        )
      : T("Found {n} questions with their answers marked in your file.", { n: found.length });
    $("genName").value = "";
    pending = [];
    renderLib();
    afterNewSet();
    return;
  }
  if (rec.diagramQs.length || rec.bankQs.length) {
    d.qs = rec.bankQs.map((q) => Object.assign({}, q)).concat(rec.diagramQs.map((q) => Object.assign({}, q)));
    S.decks.push(d);
    S.deckId = d.id;
    recent = [];
    cur = null;
    save();
    renderAll();
    next();
    const parts = [];
    if (rec.bankQs.length)
      parts.push(T("{n} questions from your question bank, with the answer key", { n: rec.bankQs.length }));
    if (rec.diagramQs.length)
      parts.push(
        T(
          rec.diagrams > 1
            ? "{n} questions on {d} diagrams, with the box to label highlighted"
            : "{n} questions on {d} diagram, with the box to label highlighted",
          { n: rec.diagramQs.length, d: rec.diagrams },
        ),
      );
    msg.className = "status ok";
    msg.textContent = T("Recognised your course material: {list}. You're practising them now.", {
      list: parts.join(T(" and ")),
    });
    $("genName").value = "";
    pending = [];
    renderLib();
    afterNewSet();
    return;
  }
  if (!useAI) {
    d.qs = makeQuestions(
      files.filter((f) => f.passages.length),
      N,
    );
    d.gv = 2;
    if (!d.qs.length) {
      msg.className = "status err";
      msg.textContent = T(
        "Couldn't find enough facts to turn into questions. Try a file with more full sentences, or use a list with answers.",
      );
      return;
    }
    S.decks.push(d);
    S.deckId = d.id;
    recent = [];
    cur = null;
    save();
    renderAll();
    next();
    msg.className = "status ok";
    msg.textContent = T(
      files.length > 1
        ? "{n} gap-fill questions made from your files. You're practising them now."
        : "{n} gap-fill questions made from your file. You're practising them now.",
      { n: d.qs.length },
    );
    $("genName").value = "";
    pending = [];
    renderLib();
    afterNewSet();
    return;
  }
  // AI path: text in parts, pictures in batches of 4
  const text = files
    .filter((f) => f.text)
    .map((f) => (files.length > 1 ? `=== From ${f.name} ===\n` : "") + f.text)
    .join("\n\n");
  const imgs = files.flatMap((f) => f.imgs || []);
  const jobs = [];
  let imgQ = imgs.length
    ? text.length <= 200
      ? N
      : text.length < 4000
        ? Math.round(N * 0.8)
        : Math.max(5, Math.round(N * 0.25))
    : 0;
  const textQ = N - imgQ;
  if (textQ > 0 && text.length > 200) {
    const parts = Math.min(10, Math.max(Math.ceil(textQ / 15), Math.ceil(text.length / 25000)));
    const ch = splitText(text, parts);
    const per = spread(textQ, ch.length);
    ch.forEach((c, k) => {
      if (per[k]) jobs.push({ n: per[k], material: c, label: `part ${k + 1} of ${ch.length}` });
    });
  }
  if (imgQ > 0) {
    const bs = [];
    for (let k = 0; k < imgs.length && bs.length < 8; k += 4) bs.push(imgs.slice(k, k + 4));
    const per = spread(imgQ, bs.length);
    bs.forEach((b, k) => {
      if (per[k]) jobs.push({ n: per[k], images: b, label: `pictures ${k + 1} of ${bs.length}` });
    });
  }
  if (!jobs.length) {
    msg.className = "status err";
    msg.textContent = T("There isn't enough in these files to write questions from.");
    return;
  }
  S.decks.push(d);
  S.deckId = d.id;
  recent = [];
  cur = null;
  save();
  renderAll();
  running = true;
  ctl = new AbortController();
  renderLib();
  $("genRun").hidden = false;
  msg.textContent = "";
  let done = 0,
    fail = null,
    started = false;
  const seen = new Set();
  const tick = () => {
    $("genBar").style.width = Math.round((100 * done) / jobs.length) + "%";
    $("genStatus").textContent = T("Writing questions… {n} so far", { n: d.qs.length });
  };
  tick();
  let ji = 0;
  async function worker() {
    while (ji < jobs.length && !fail) {
      const job = jobs[ji++];
      try {
        const res = await aiCall(
          {
            n: job.n,
            title: name,
            label: job.label,
            material: job.material || "",
            images: job.images || [],
            avoid: d.qs.slice(-30).map((x) => x.q.slice(0, 90)),
          },
          ctl.signal,
        );
        for (const q of cleanAI(res)) {
          const k = q.q.toLowerCase();
          if (seen.has(k)) continue;
          seen.add(k);
          d.qs.push(q);
        }
      } catch (e) {
        if (e.name === "AbortError") {
          fail = { stop: true };
        } else if (/code|not set up|limit/i.test(e.message)) fail = { msg: e.message };
      }
      done++;
      tick();
      if (d.qs.length) {
        save();
        renderSide();
        renderDecks();
        if (!started) {
          started = true;
          next();
        }
      }
    }
  }
  await Promise.all([worker(), worker()]);
  running = false;
  ctl = null;
  $("genRun").hidden = true;
  if (!d.qs.length) {
    S.decks = S.decks.filter((x) => x.id !== d.id);
    fallbackDeck();
    save();
    renderAll();
    next();
    msg.className = "status err";
    msg.textContent =
      fail && fail.msg
        ? fail.msg
        : T("No questions came back. Try again, or switch off the AI option to use the free question maker.");
  } else {
    save();
    renderAll();
    if (!started) next();
    msg.className = fail && fail.msg ? "status err" : "status ok";
    msg.textContent =
      T("{n} questions ready in “{name}”.", { n: d.qs.length, name }) +
      " " +
      (fail && fail.msg
        ? fail.msg
        : T(fail ? "Stopped early; the questions so far are kept." : "You're practising them now."));
    $("genName").value = "";
    pending = [];
  }
  renderLib();
});

function placeMark(el, box) {
  if (!box) {
    el.hidden = true;
    return;
  }
  const pad = 0.008;
  el.style.left = (box[0] - pad) * 100 + "%";
  el.style.top = (box[1] - pad) * 100 + "%";
  el.style.width = (box[2] + 2 * pad) * 100 + "%";
  el.style.height = (box[3] + 2 * pad) * 100 + "%";
  el.hidden = false;
}
$("qZoom").addEventListener("click", () => {
  $("viewerImg").src = $("qImg").src;
  placeMark($("viewerMark"), cur && cur.q.box);
  $("viewer").hidden = false;
  $("viewerClose").focus();
  const go = () => {
    if (!$("viewerMark").hidden) $("viewerMark").scrollIntoView({ block: "center", inline: "center" });
  };
  if ($("viewerImg").complete) requestAnimationFrame(go);
  else $("viewerImg").onload = go;
});
$("viewerClose").addEventListener("click", () => {
  $("viewer").hidden = true;
  $("qZoom").focus({ preventScroll: true });
});
document.addEventListener(
  "keydown",
  (e) => {
    if (e.key === "Escape" && !$("viewer").hidden) {
      $("viewer").hidden = true;
    }
  },
  true,
);

/* changing language: the words fade out with a soft blur and the new ones come in as a wave down the screen */
function hasOwnText(el) {
  for (const n of el.childNodes) {
    if (n.nodeType === 3 && n.nodeValue.trim()) return true;
  }
  return false;
}
const NO_WORDS = /^[\d\s?%·:/.,+−×-]*$/; // numbers and symbols read the same in both languages
function ownText(el) {
  let s = "";
  for (const n of el.childNodes) {
    if (n.nodeType === 3) s += n.nodeValue;
  }
  return s.trim();
}
function hasBox(el) {
  // a button, chip or pill: only its words should fade, not its background
  const cs = getComputedStyle(el);
  return (
    cs.backgroundColor !== "rgba(0, 0, 0, 0)" ||
    cs.backgroundImage !== "none" ||
    Number.parseFloat(cs.borderTopWidth) > 0 ||
    cs.boxShadow !== "none"
  );
}
function textTargets() {
  const out = [],
    H = innerHeight;
  document.querySelectorAll(".app *").forEach((el) => {
    const s = ownText(el);
    if (!s || NO_WORDS.test(s) || el.closest(".lang") || el.matches(GLASSY) || el.querySelector(GLASSY))
      return;
    const r = el.getBoundingClientRect();
    if (!r.width || r.bottom < 0 || r.top > H) return;
    out.push([el, r.top, hasBox(el)]);
  });
  return out;
}
let LANG_BUSY = false,
  LANG_NEXT = null;
const WORDS_OUT = [
  { opacity: 1, filter: "blur(0)" },
  { opacity: 0, filter: "blur(6px)", transform: "translateY(-3px)" },
];
const WORDS_IN = [
  { opacity: 0, filter: "blur(6px)", transform: "translateY(5px)" },
  { opacity: 1, filter: "blur(0)", transform: "none" },
];
async function switchLang(lang) {
  if (LANG_BUSY) {
    LANG_NEXT = lang;
    placeLangPreview(lang);
    return;
  } // a quick second tap wins once this one ends
  LANG_BUSY = true;
  const apply = () => {
    LANG = lang;
    try {
      localStorage.setItem("thelearner.lang", LANG);
    } catch {
      /* storage may be blocked */
    }
    applyLang();
  };
  if (REDUCED.matches) {
    apply();
    LANG_BUSY = false;
    return;
  }
  placeLangPreview(lang);
  const outs = [];
  textTargets().forEach(([el, , box]) => {
    try {
      outs.push(
        el.animate(box ? [{ color: "transparent" }] : WORDS_OUT, {
          duration: 140,
          easing: "cubic-bezier(.4,0,1,1)",
          fill: "forwards",
        }),
      );
    } catch {
      /* no animation */
    }
  });
  await Promise.all(outs.map((a) => a.finished.catch(noop)));
  apply();
  outs.forEach((a) => a.cancel());
  const H = innerHeight;
  textTargets().forEach(([el, top, box]) => {
    const delay = Math.max(0, Math.min(1, top / H)) * 170;
    try {
      el.animate(
        box ? [{ color: "transparent" }, {}] : WORDS_IN,
        box
          ? { duration: 320, delay, easing: "ease-out", fill: "backwards" }
          : { duration: 480, delay, easing: springEase(), fill: "backwards" },
      );
    } catch {
      /* no animation */
    }
  });
  LANG_BUSY = false;
  if (LANG_NEXT) {
    const n = LANG_NEXT;
    LANG_NEXT = null;
    if (n !== LANG) switchLang(n).catch(noop);
    else placeLangPreview(LANG);
  }
}
function placeLangPreview(lang) {
  // move the pill right away, before the words change
  document
    .querySelectorAll(".lang button")
    .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.lang === lang)));
  placeLangThumb();
}
document.querySelectorAll(".lang button").forEach((b) =>
  b.addEventListener("click", () => {
    if (LANG === b.dataset.lang && !LANG_BUSY) return;
    SFX.play("tap");
    buzz(6);
    switchLang(b.dataset.lang).catch(noop);
  }),
);
function applyLang() {
  applyStatic();
  renderAll();
  renderSess();
  renderMode();
  renderXP();
  if (cur && cur.q) {
    const st = stats()[cur.i];
    $("qWhy").textContent = T(
      !st
        ? "New"
        : st.rt != null && turn >= st.rt
          ? "Coming back to one you missed"
          : st.due <= Date.now()
            ? "Due for review"
            : "Extra practice",
    );
    if (cur.q.img)
      $("qFigCap").textContent = T(
        cur.q.box
          ? "Answer for the box highlighted in orange. Tap the diagram to zoom in."
          : "Tap the diagram to zoom in.",
      );
    if (!$("pano").hidden && cur.tries) renderPanorama(Math.min(3, cur.tries));
  }
  if (!$("breakCard").hidden) showBreak(true);
  // things drawn by code rather than fixed page text
  paintSound();
  $("soundBtn").setAttribute("aria-label", T(SFX.on ? "Sound on" : "Sound off"));
  paintTheme();
  renderAcct();
  authTab(!!$("authForm").dataset.reg);
  paintResearch();
  paintLinkCount();
  if (PV.paper || PV.key || $("gabText").value.trim()) renderProva();
  requestAnimationFrame(placeSegThumbs);
}

/* ---------------- accounts and sync ---------------- */
const ACC = {
  user: null,
  accounts: false,
  google: false,
  t: 0,
  pushT: null,
  busy: false,
  again: false,
  err: "",
  libSkipped: false,
};
async function api(path, opts) {
  const o = Object.assign({ credentials: "same-origin", cache: "no-store" }, opts || {});
  if (o.body !== undefined) {
    o.headers = Object.assign({ "content-type": "application/json", "x-tl": "1" }, o.headers || {});
    if (typeof o.body !== "string") o.body = JSON.stringify(o.body);
  }
  const r = await fetch(path, o);
  let d = {};
  try {
    d = await r.json();
  } catch {
    /* optional step: ignore and carry on */
  }
  if (!r.ok) {
    const err = new Error(d.error || "http " + r.status);
    err.status = r.status;
    throw err;
  }
  return d;
}
function queuePush() {
  if (!ACC.user) return;
  clearTimeout(ACC.pushT);
  ACC.pushT = setTimeout(push, 2500);
  renderAcct();
}
async function push() {
  if (!ACC.user) return;
  if (ACC.busy) {
    ACC.again = true;
    return;
  }
  ACC.busy = true;
  ACC.err = "";
  try {
    const st = JSON.stringify(S),
      lb = JSON.stringify(LIB);
    const d = await api("/api/progress", {
      method: "PUT",
      body: { state: st, lib: lb.length < 3500000 ? lb : null },
    });
    ACC.t = d.t;
    ACC.libSkipped = d.libSaved === false || lb.length >= 3500000;
  } catch (e) {
    ACC.err = e.status === 401 ? "signedout" : "offline";
    if (e.status === 401) signedOut(true);
  }
  ACC.busy = false;
  renderAcct();
  if (ACC.again) {
    ACC.again = false;
    queuePush();
  }
}
function mergeInto(base, extra, extraLib) {
  // adds sets that exist only on this device; nothing is overwritten
  const have = new Set(base.decks.map((d) => d.id));
  extra.decks
    .filter((d) => !have.has(d.id))
    .forEach((d) => {
      base.decks.push(d);
      ["stats", "fixes", "topics", "exams"].forEach((k) => {
        if (extra[k] && extra[k][d.id]) (base[k] ||= {})[d.id] = extra[k][d.id];
      });
    });
  base.xp = Math.max(base.xp || 0, extra.xp || 0);
  if (extra.days)
    base.days = [...new Set([...(base.days || []), ...extra.days])].sort((a, b) => a.localeCompare(b));
  const libIds = new Set(LIB.map((f) => f.id));
  (extraLib || []).forEach((f) => {
    if (!libIds.has(f.id)) LIB.push(f);
  });
  return base;
}
function readLocal(key, fallback) {
  try {
    const r = localStorage.getItem(key);
    return r ? JSON.parse(r) : fallback;
  } catch {
    return fallback;
  }
}
async function enterAccount(user, fresh) {
  ACC.user = user;
  useStore(user.id);
  const guest = readLocal("aprecall.v2", null),
    guestLib = readLocal("aprecall.lib.v2", []);
  S = Object.assign(S0(), readLocal(LS, {}));
  LIB = readLocal(LSLIB, []);
  let server = null;
  try {
    server = await api("/api/progress");
  } catch {
    ACC.err = "offline";
  }
  if (server && server.state) {
    try {
      const sv = JSON.parse(server.state);
      if (sv && sv.stats && (server.t >= (ACC.t || 0) || !S.decks.length)) S = Object.assign(S0(), sv);
    } catch {
      /* optional step: ignore and carry on */
    }
    if (server.lib) {
      try {
        const l = JSON.parse(server.lib);
        if (Array.isArray(l)) LIB = l;
      } catch {
        /* optional step: ignore and carry on */
      }
    }
    ACC.t = server.t;
  }
  const mk = "thelearner.merged." + user.id;
  if (guest && guest.decks && guest.decks.length && !readLocal(mk, false)) {
    mergeInto(S, guest, guestLib);
    try {
      localStorage.setItem(mk, "true");
    } catch {
      /* optional step: ignore and carry on */
    }
  }
  idfCache = null;
  if (!lists().find((d) => d.id === S.deckId)) fallbackDeck();
  if (S.daily.date !== today()) S.daily = { date: today(), n: 0 };
  try {
    localStorage.setItem("thelearner.who", "user");
  } catch {
    /* optional step: ignore and carry on */
  }
  save();
  saveLib();
  recent = [];
  cur = null;
  renderMode();
  renderXP();
  renderAll();
  next();
  renderAcct();
  refreshResearch().catch(noop);
  if (fresh) {
    go(lists().length ? "home" : "sets");
    toast(T("Signed in as {e}. Your progress is saved online.", { e: user.email }));
  }
  push().catch(noop);
}
function signedOut(expired) {
  ACC.user = null;
  clearTimeout(ACC.pushT);
  useStore(null);
  S = Object.assign(S0(), readLocal(LS, {}));
  LIB = readLocal(LSLIB, []);
  idfCache = null;
  if (!lists().find((d) => d.id === S.deckId)) fallbackDeck();
  recent = [];
  cur = null;
  renderMode();
  renderXP();
  renderAll();
  next();
  renderAcct();
  refreshResearch().catch(noop);
  if (expired) toast(T("You were signed out. Sign in again to keep syncing."));
  showAuth();
}
function renderAcct() {
  const u = ACC.user,
    b = $("acctBtn");
  b.hidden = !ACC.accounts && !u;
  $("acctAv").textContent = u ? (u.name || u.email || "?").trim().charAt(0).toUpperCase() : "?";
  $("acctName").textContent = u ? u.name || u.email.split("@")[0] : T("Guest");
  b.classList.toggle("on", !!u);
  if (u) {
    $("acctMail").textContent = u.email;
    const when = ACC.t
      ? new Date(ACC.t).toLocaleTimeString(LANG === "pt" ? "pt-BR" : "en-GB", {
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";
    $("acctSync").textContent =
      ACC.err === "offline"
        ? T("Not synced: no connection. It will try again.")
        : ACC.busy || (ACC.pushT && !ACC.t)
          ? T("Syncing…")
          : when
            ? T("Saved online at {t}.", { t: when }) +
              (ACC.libSkipped
                ? " " + T("Your file library is too big to sync, so it stays on this device.")
                : "")
            : T("Syncing…");
  }
}
function showAuth(instant) {
  $("authForms").hidden = !ACC.accounts;
  $("authOff").hidden = ACC.accounts;
  $("googleBox").hidden = !ACC.google;
  $("authMsg").textContent = "";
  go("auth", instant === true ? { instant: true } : undefined);
}
// The page opens behind a short splash until it knows whether to show your sets or the sign-in screen,
// so the home screen never flashes before the sign-in screen.
function unboot() {
  const h = document.documentElement;
  if (!h.classList.contains("booting")) return;
  const b = $("boot");
  h.classList.remove("booting");
  if (b && !REDUCED.matches) {
    b.classList.add("leaving");
    setTimeout(() => b.remove(), 520);
  } else if (b) b.remove();
  goNow(VIEW);
}
function authTab(reg) {
  $("tabLogin").setAttribute("aria-selected", String(!reg));
  $("tabReg").setAttribute("aria-selected", String(reg));
  $("nameRow").hidden = !reg;
  $("pwHint").hidden = !reg;
  $("authPw").setAttribute("autocomplete", reg ? "new-password" : "current-password");
  $("authGo").textContent = T(reg ? "Create account" : "Sign in");
  $("authForm").dataset.reg = reg ? "1" : "";
  $("authMsg").textContent = "";
  requestAnimationFrame(placeSegThumbs);
  if (reg && !REDUCED.matches)
    [$("nameRow"), $("pwHint")].forEach((el, k) => {
      try {
        el.animate(
          [
            { opacity: 0, transform: "translateY(-8px) scale(.98)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: 520, delay: k * 60, easing: springEase(), fill: "backwards" },
        );
      } catch {
        /* no animation */
      }
    });
}
$("tabLogin").addEventListener("click", () => authTab(false));
$("tabReg").addEventListener("click", () => authTab(true));
$("authForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const reg = !!$("authForm").dataset.reg,
    msg = $("authMsg"),
    email = $("authEmail").value.trim(),
    pw = $("authPw").value;
  const at = email.indexOf("@");
  if (/\s/.test(email) || at < 1 || email.lastIndexOf(".") < at + 2 || email.endsWith(".")) {
    msg.className = "status err";
    msg.textContent = T("Type a valid e-mail address.");
    return;
  }
  if (pw.length < 8) {
    msg.className = "status err";
    msg.textContent = T("Use a password with at least 8 characters.");
    return;
  }
  msg.className = "status";
  msg.textContent = T(reg ? "Creating your account…" : "Signing in…");
  $("authGo").disabled = true;
  try {
    const d = await api("/api/auth", {
      method: "POST",
      body: { action: reg ? "register" : "login", email, password: pw, name: $("authName").value.trim() },
    });
    $("authPw").value = "";
    await enterAccount(d.user, true);
  } catch (err) {
    msg.className = "status err";
    msg.textContent = T(err.message || "Something went wrong. Try again.");
  }
  $("authGo").disabled = false;
});
$("guestGo").addEventListener("click", () => {
  try {
    localStorage.setItem("thelearner.who", "guest");
  } catch {
    /* optional step: ignore and carry on */
  }
  SFX.play("tap");
  go(lists().length ? "home" : "sets");
});
$("acctBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  if (!ACC.user) {
    showAuth();
    return;
  }
  const m = $("acctMenu"),
    open = m.hidden;
  m.hidden = !open;
  $("acctBtn").setAttribute("aria-expanded", String(open));
  renderAcct();
});
document.addEventListener("click", (e) => {
  if (!$("acctMenu").hidden && !$("acctMenu").contains(e.target)) {
    $("acctMenu").hidden = true;
    $("acctBtn").setAttribute("aria-expanded", "false");
  }
});
$("acctDel").addEventListener("click", () => {
  $("acctDelAsk").hidden = !$("acctDelAsk").hidden;
});
$("acctDelYes").addEventListener("click", async () => {
  try {
    await api("/api/auth", { method: "POST", body: { action: "delete" } });
    const uid = ACC.user && ACC.user.id;
    if (uid) {
      try {
        localStorage.removeItem("aprecall.v2.u." + uid);
        localStorage.removeItem("aprecall.lib.v2.u." + uid);
        localStorage.removeItem("thelearner.merged." + uid);
        localStorage.removeItem("thelearner.who");
      } catch {
        /* storage may be blocked */
      }
    }
    $("acctMenu").hidden = true;
    $("acctDelAsk").hidden = true;
    signedOut(false);
    toast(T("Your account was deleted."));
  } catch (e) {
    toast(T(e.message || "Something went wrong. Try again."));
  }
});
$("acctSyncNow").addEventListener("click", () => {
  push().catch(noop);
});
$("acctOut").addEventListener("click", async () => {
  $("acctMenu").hidden = true;
  await push();
  try {
    await api("/api/auth", { method: "POST", body: { action: "logout" } });
  } catch {
    /* optional step: ignore and carry on */
  }
  try {
    localStorage.removeItem("thelearner.who");
  } catch {
    /* optional step: ignore and carry on */
  }
  signedOut(false);
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && ACC.user && ACC.pushT) {
    clearTimeout(ACC.pushT);
    push().catch(noop);
  }
});
async function initAuth() {
  const p = new URLSearchParams(location.search),
    login = p.get("login");
  if (login) {
    try {
      history.replaceState(null, "", location.pathname + location.hash);
    } catch {
      /* optional step: ignore and carry on */
    }
  }
  const [d, st] = await Promise.all([
    api("/api/auth").catch(() => null),
    api("/api/status").catch(() => null),
  ]);
  ACC.accounts = !!(d && d.accounts);
  ACC.google = !!(d && d.google);
  RS.enabled = !!(st && st.research);
  if (d && d.user) {
    await enterAccount(d.user, login === "ok");
    unboot();
    refreshResearch().catch(noop);
    return;
  }
  renderAcct();
  refreshResearch().catch(noop);
  if (login && login !== "ok") {
    showAuth(true);
    unboot();
    const m = $("authMsg");
    m.className = "status err";
    m.textContent = T(
      login === "unverified"
        ? "That Google account has no verified e-mail."
        : login === "cancelled"
          ? "Google sign-in was cancelled."
          : "Google sign-in didn't work. Try again.",
    );
    return;
  }
  let who = null;
  try {
    who = localStorage.getItem("thelearner.who");
  } catch {
    /* optional step: ignore and carry on */
  }
  if (ACC.accounts && who !== "guest") showAuth(true);
  unboot();
}

/* ---------------- start ---------------- */
load();
if (!lists().find((d) => d.id === S.deckId)) fallbackDeck();
if (S.daily.date !== today()) S.daily = { date: today(), n: 0 };
applyStatic();
if (!S.mode) S.mode = "mix";
if (S.xp == null) S.xp = 0;
paintTheme();
paintSound();
$("soundBtn").setAttribute("aria-label", T(SFX.on ? "Sound on" : "Sound off"));
renderMode();
renderXP();
$("examDate").value = S.exam || "";
$("studyMin").value = String(S.minutes || 30);
renderAll();
next();
{
  const h = (location.hash || "").slice(1);
  go(["sets", "set", "progress"].includes(h) ? h : "home", { instant: true });
}
if (document.fonts && document.fonts.ready)
  document.fonts.ready
    .then(() => {
      placeTabPill();
      placeLangThumb();
      placeSegThumbs();
    })
    .catch(noop);
checkAI().catch(noop);
authTab(false);
{
  // a returning guest or signed-in student sees their app at once; only a first visit waits for the account check
  let who0 = null;
  try {
    who0 = localStorage.getItem("thelearner.who");
  } catch {
    /* storage may be blocked */
  }
  if (who0 && !new URLSearchParams(location.search).get("login")) unboot();
  setTimeout(unboot, 5000);
}
initAuth().catch(noop).finally(unboot);
/* soft light that follows the pointer (mouse and trackpad only) */
if (window.matchMedia("(hover:hover) and (pointer:fine)").matches) {
  document.addEventListener(
    "pointermove",
    (e) => {
      const c = e.target instanceof Element && e.target.closest(".setcard,.continue,.opt,.hero");
      if (!c) return;
      const r = c.getBoundingClientRect();
      c.style.setProperty("--mx", (((e.clientX - r.left) / r.width) * 100).toFixed(1) + "%");
      c.style.setProperty("--my", (((e.clientY - r.top) / r.height) * 100).toFixed(1) + "%");
    },
    { passive: true },
  );
}

/* ---------------- phone app: offline + home screen ---------------- */
if (
  "serviceWorker" in navigator &&
  location.protocol === "https:" &&
  !/claude\.ai|claudeusercontent/.test(location.hostname)
) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
let installEvt = null;
const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installEvt = e;
  if (!standalone) {
    $("installRow").hidden = false;
    $("installBtn").hidden = false;
  }
});
$("installBtn").addEventListener("click", async () => {
  if (!installEvt) return;
  installEvt.prompt();
  try {
    await installEvt.userChoice;
  } catch {
    /* optional step: ignore and carry on */
  }
  installEvt = null;
  $("installRow").hidden = true;
});
if (!standalone && /iphone|ipad|ipod/i.test(navigator.userAgent) && location.protocol === "https:") {
  $("installRow").hidden = false;
  $("installBtn").hidden = true;
  $("installTxt").textContent = T(
    "To use it like an app: tap the Share button in Safari, then “Add to Home Screen”.",
  );
}
