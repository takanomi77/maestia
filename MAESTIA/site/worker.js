/* Aducate sync service.
   The page keeps notes and flashcards in localStorage. This worker stores a
   copy under a key derived from the user's sync code (SHA-256, computed in the
   browser), so the plain code is never sent or stored. Notes are merged by id
   and the flashcard deck is last-write-wins, so two devices converge. */

const HASH = /^[a-f0-9]{64}$/;
const MAX_BODY = 512 * 1024;
const MAX_NOTES = 2000;
const MAX_MEMORY_BODY = 256 * 1024;
const MAX_MEMORY_EVENTS = 100;
const MAX_MEMORY_STATES = 100;
const MAX_MEMORY_CURSOR_ROWS = 100;
const MAX_MEMORY_TIME = 4102444800000; /* 2100-01-01 */
const MEMORY_RATINGS = { again: 1, hard: 2, good: 3, easy: 4 };
const MEMORY_STATES = { learning: 1, review: 1, relearning: 1 };

function json(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

const readyDbs = new WeakSet();
async function schema(db) {
  if (readyDbs.has(db)) return;
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS syncs (h TEXT PRIMARY KEY, data TEXT NOT NULL, u INTEGER NOT NULL)"
    )
    .run();
  await db.prepare("CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, pass_hash TEXT NOT NULL, salt TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user', status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS bug_reports (id TEXT PRIMARY KEY, user_id TEXT, category TEXT NOT NULL, feature TEXT, severity TEXT NOT NULL, description TEXT NOT NULL, screenshot TEXT, status TEXT NOT NULL DEFAULT 'open', admin_note TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS security_events (id TEXT PRIMARY KEY, type TEXT NOT NULL, ip TEXT, detail TEXT, created_at INTEGER NOT NULL)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS admin_actions (id TEXT PRIMARY KEY, admin_id TEXT NOT NULL, action TEXT NOT NULL, target TEXT, detail TEXT, created_at INTEGER NOT NULL)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS reset_tokens (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS memory_events (user_id TEXT NOT NULL, event_id TEXT NOT NULL, device_id TEXT NOT NULL, card_key TEXT NOT NULL, card_id TEXT NOT NULL DEFAULT '', deck_id TEXT NOT NULL DEFAULT '', deck_title TEXT NOT NULL DEFAULT '', preview TEXT NOT NULL DEFAULT '', t INTEGER NOT NULL, rating TEXT NOT NULL, r INTEGER NOT NULL, mode TEXT NOT NULL DEFAULT 'review', prev_interval REAL NOT NULL DEFAULT 0, interval REAL NOT NULL DEFAULT 0, ease REAL NOT NULL DEFAULT 2.5, due INTEGER NOT NULL, state_json TEXT, history_only INTEGER NOT NULL DEFAULT 0, received_at INTEGER NOT NULL, change_seq INTEGER NOT NULL, PRIMARY KEY (user_id, event_id))").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS memory_states (user_id TEXT NOT NULL, card_key TEXT NOT NULL, card_id TEXT NOT NULL DEFAULT '', deck_id TEXT NOT NULL DEFAULT '', deck_title TEXT NOT NULL DEFAULT '', preview TEXT NOT NULL DEFAULT '', state_json TEXT NOT NULL, winner_seq INTEGER NOT NULL DEFAULT 0, last_reviewed_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, change_seq INTEGER NOT NULL, PRIMARY KEY (user_id, card_key))").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS memory_changes (seq INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (user_id, kind, ref))").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS memory_events_user_change ON memory_events (user_id, change_seq)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS memory_events_user_card ON memory_events (user_id, card_key, t)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS memory_states_user_change ON memory_states (user_id, change_seq)").run();
  await db.prepare("CREATE INDEX IF NOT EXISTS memory_changes_user_seq ON memory_changes (user_id, seq)").run();
  readyDbs.add(db);
}

function mergeNotes(a, b) {
  const seen = new Set();
  const out = [];
  (a || []).concat(b || []).forEach((n) => {
    if (!n || typeof n.id !== "string" || typeof n.x !== "string") return;
    if (seen.has(n.id)) return;
    seen.add(n.id);
    out.push({ id: n.id.slice(0, 60), x: n.x.slice(0, 20000) });
  });
  return out.slice(0, MAX_NOTES);
}

function cleanTrash(v) {
  if (!Array.isArray(v)) return [];
  const seen = new Set();
  const out = [];
  v.forEach((id) => {
    if (typeof id !== "string" || !id) return;
    if (seen.has(id)) return;
    seen.add(id);
    out.push(id.slice(0, 60));
  });
  return out.slice(0, 2000);
}

function cleanDeck(d) {
  if (!d || typeof d !== "object") return null;
  const u = Number(d.u) || 0;
  if (d.cleared) return { cleared: true, u };
  if (!Array.isArray(d.cards) || !d.cards.length) return null;
  const cards = d.cards
    .filter((c) => c && typeof c.q === "string" && typeof c.a === "string")
    .slice(0, 200)
    .map((c) => ({ q: c.q.slice(0, 1000), a: c.a.slice(0, 2000) }));
  if (!cards.length) return null;
  return {
    title: String(d.title || "").slice(0, 300),
    cards,
    ci: Math.max(0, Math.min(cards.length, Number(d.ci) || 0)),
    known: Math.max(0, Number(d.known) || 0),
    u,
  };
}

function newer(a, b) {
  if (!a) return b;
  if (!b) return a;
  return (Number(b.u) || 0) > (Number(a.u) || 0) ? b : a;
}

async function sync(req, env, url) {
  if (url.pathname === "/api/sync/rotate" && req.method === "POST") {
    if (limited(req.headers.get("cf-connecting-ip")||"")) return json({error:"too many requests"},429);
    let body; try{body=await req.json()}catch(e){return json({error:"bad json"},400)}
    const oldH=String(body.old||""); const newH=String(body.new||"");
    if(!HASH.test(oldH)||!HASH.test(newH)) return json({error:"bad code"},400);
    if(oldH===newH) return json({error:"same code"},400);
    const row=await env.DB.prepare("SELECT data FROM syncs WHERE h = ?1").bind(oldH).first();
    if(row){
      await env.DB.prepare("INSERT INTO syncs (h,data,u) VALUES (?1,?2,?3) ON CONFLICT(h) DO UPDATE SET data=?2,u=?3")
        .bind(newH,row.data,Date.now()).run();
      await env.DB.prepare("DELETE FROM syncs WHERE h = ?1").bind(oldH).run();
      await logSecurity(env,"sync_rotated",req.headers.get("cf-connecting-ip")||"unknown",oldH.slice(0,12));
    }
    return json({ok:true,migrated:!!row});
  }
  const hash = url.pathname.slice("/api/sync/".length);
  if (!HASH.test(hash)) return json({ error: "bad sync code" }, 400);
  if (!env.DB) return json({ error: "sync is not available" }, 503);
  await schema(env.DB);

  if (req.method === "GET") {
    const row = await env.DB.prepare("SELECT data FROM syncs WHERE h = ?1")
      .bind(hash)
      .first();
    if (!row) return json({ error: "not found" }, 404);
    return new Response(row.data, {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }

  if (req.method === "DELETE") {
    await env.DB.prepare("DELETE FROM syncs WHERE h = ?1").bind(hash).run();
    await logSecurity(env,"sync_revoked",req.headers.get("cf-connecting-ip")||"unknown",hash.slice(0,12));
    return json({ok:true});
  }
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const len = Number(req.headers.get("content-length") || 0);
  if (len > MAX_BODY) return json({ error: "too large" }, 413);

  let body;
  try {
    body = await req.json();
  } catch (e) {
    return json({ error: "bad json" }, 400);
  }
  if (!body || typeof body !== "object") return json({ error: "bad body" }, 400);

  const incoming = {
    notes: mergeNotes([], body.notes),
    trash: cleanTrash(body.trash),
    deck: cleanDeck(body.deck),
  };

  const row = await env.DB.prepare("SELECT data FROM syncs WHERE h = ?1")
    .bind(hash)
    .first();
  let prev = {};
  if (row) {
    try {
      prev = JSON.parse(row.data) || {};
    } catch (e) {
      prev = {};
    }
  }

  const trash = Array.from(
    new Set(cleanTrash(prev.trash).concat(incoming.trash))
  ).slice(0, 2000);
  const gone = new Set(trash);
  const out = {
    notes: mergeNotes(incoming.notes, prev.notes).filter((n) => !gone.has(n.id)),
    trash,
    deck: newer(prev.deck, incoming.deck),
    at: Date.now(),
  };
  const text = JSON.stringify(out);
  await env.DB.prepare(
    "INSERT INTO syncs (h, data, u) VALUES (?1, ?2, ?3) ON CONFLICT(h) DO UPDATE SET data = ?2, u = ?3"
  )
    .bind(hash, text, out.at)
    .run();

  return new Response(text, {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}


/* ---------------------------------------------------------------------------
   AI gateway.
   Provider keys live only in Worker secrets (OPENROUTER_API_KEY, OPENAI_API_KEY,
   GROQ_API_KEY, GEMINI_API_KEY, ANTHROPIC_API_KEY). The browser never receives
   a key; it only learns which providers the server has, and asks this route for
   an answer. The response is plain JSON and never echoes the key.
   ------------------------------------------------------------------------- */

const AI = {
  groq: {
    name: "Groq",
    base: "https://api.groq.com/openai/v1",
    env: "GROQ_API_KEY",
    kind: "openai",
    models: ["openai/gpt-oss-120b", "openai/gpt-oss-20b"],
  },
  openrouter: {
    name: "OpenRouter",
    base: "https://openrouter.ai/api/v1",
    env: "OPENROUTER_API_KEY",
    kind: "openai",
    free: true,
    models: [
      "openrouter/free",
      "google/gemma-3-27b-it:free",
      "meta-llama/llama-3.3-70b-instruct:free",
    ],
  },
  openai: {
    name: "OpenAI",
    base: "https://api.openai.com/v1",
    env: "OPENAI_API_KEY",
    kind: "openai",
    models: ["gpt-4o-mini", "gpt-4o"],
  },
  gemini: {
    name: "Google Gemini",
    base: "https://generativelanguage.googleapis.com/v1beta",
    env: "GEMINI_API_KEY",
    kind: "gemini",
    models: ["gemini-2.5-flash", "gemini-2.0-flash"],
  },
  anthropic: {
    name: "Anthropic",
    base: "https://api.anthropic.com/v1",
    env: "ANTHROPIC_API_KEY",
    kind: "anthropic",
    models: ["claude-3-5-haiku-latest"],
  },
};

const RL = new Map();
function limited(ip) {
  const now = Date.now();
  const row = RL.get(ip) || { n: 0, t: now };
  if (now - row.t > 60000) {
    row.n = 0;
    row.t = now;
  }
  row.n++;
  RL.set(ip, row);
  if (RL.size > 500) RL.clear();
  return row.n > 40;
}

/* The free tier moves: a slug that answered yesterday can be paid-only today
   (the provider answers 404 "this model is unavailable for free"). The public
   model list says which models still cost nothing, so the gateway asks it every
   half hour and only ever dials live free models. */
const FREE = { at: 0, ids: [] };
async function freeModels() {
  if (Date.now() - FREE.at < 30 * 60 * 1000) return FREE.ids;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch("https://openrouter.ai/api/v1/models", {
      signal: ctl.signal,
      headers: { accept: "application/json" },
    });
    const j = await r.json().catch(() => null);
    const rows = (j && j.data) || [];
    const ids = [];
    rows.forEach((m) => {
      if (!m || !m.id) return;
      const pr = m.pricing || {};
      if (Number(pr.prompt) !== 0 || Number(pr.completion) !== 0) return;
      // only text out: image and music models would take a chat request and
      // return nothing usable
      const arch = m.architecture || {};
      const out = arch.output_modalities;
      if (Array.isArray(out) && out.indexOf("text") < 0) return;
      // "text+image->text+audio" and friends are not chat models
      if (arch.modality && !/->text$/.test(String(arch.modality))) return;
      ids.push(String(m.id));
    });
    // the router first: it picks whatever free model has room right now
    ids.sort((a, b) =>
      a === "openrouter/free" ? -1 : b === "openrouter/free" ? 1 : a.localeCompare(b)
    );
    if (ids.length) {
      FREE.ids = ids.slice(0, 12);
      FREE.at = Date.now();
    }
  } catch (e) {
    // try again in five minutes instead of on every request
    FREE.at = Date.now() - 25 * 60 * 1000;
  } finally {
    clearTimeout(t);
  }
  return FREE.ids;
}

async function status(env) {
  const providers = [];
  const free = await freeModels();
  for (const id of Object.keys(AI)) {
    const c = AI[id];
    if (!env[c.env]) continue;
    const models = c.free && free.length ? free : c.models;
    providers.push({ id, name: c.name, models, free: !!c.free });
  }
  return {
    providers,
    default: providers.length
      ? { provider: providers[0].id, model: providers[0].models[0] }
      : null,
  };
}

function safeModel(v) {
  const s = String(v || "");
  return /^[A-Za-z0-9._:\/-]{1,120}$/.test(s) ? s : "";
}

async function callAI(p, env, model, body, signal) {
  const key = env[p.env];
  const base = p.base.replace(/\/+$/, "");
  let system = String(body.system || "");
  if (body.json) system += "\nRespond with valid JSON only.";
  system = system.slice(0, 4000);
  const prompt = String(body.prompt || "").slice(0, 24000);
  const max = Math.max(64, Math.min(4096, Number(body.max) || 1600));
  const temp =
    typeof body.temp === "number" ? Math.max(0, Math.min(1.5, body.temp)) : 0.4;

  if (p.kind === "gemini") {
    const url =
      base + "/models/" + encodeURIComponent(model) + ":generateContent";
    const r = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": key,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          maxOutputTokens: max,
          temperature: temp,
          ...(body.json ? { responseMimeType: "application/json" } : {}),
        },
      }),
      signal,
    });
    const j = await r.json().catch(() => null);
    return finish(r, j, () => {
      const c = (j.candidates || [])[0] || {};
      const txt = ((c.content || {}).parts || [])
        .map((x) => x.text || "")
        .join("");
      return txt.trim();
    });
  }

  if (p.kind === "anthropic") {
    const r = await fetch(base + "/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: max,
        temperature: temp,
        system,
        messages: [{ role: "user", content: prompt }],
      }),
      signal,
    });
    const j = await r.json().catch(() => null);
    return finish(r, j, () =>
      ((j && j.content) || [])
        .filter((x) => x && x.type === "text")
        .map((x) => x.text || "")
        .join("")
        .trim()
    );
  }

  const r = await fetch(base + "/chat/completions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + key,
      ...(p.free
        ? {
            "HTTP-Referer": "https://aducate-dr7pgo.freebuff.site",
            "X-Title": "SKIPPER",
          }
        : {}),
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
      max_tokens: max,
      temperature: temp,
      ...(body.json ? { response_format: { type: "json_object" } } : {}),
    }),
    signal,
  });
  const j = await r.json().catch(() => null);
  return finish(r, j, () => {
    const msg = ((j && j.choices) || [])[0] || {};
    let txt = (msg.message || {}).content;
    if (Array.isArray(txt)) txt = txt.map((x) => (x && x.text) || "").join("");
    return String(txt || "").trim();
  });
}

function finish(r, j, pick) {
  if (!r.ok) {
    const detail = (j && j.error && (j.error.message || j.error)) || "";
    const err = new Error(
      typeof detail === "string" && detail
        ? detail.slice(0, 300)
        : "provider returned HTTP " + r.status
    );
    err.status = r.status;
    throw err;
  }
  const text = pick();
  if (!text) {
    const e = new Error("the model returned an empty answer");
    e.status = 502;
    throw e;
  }
  return { text };
}

async function aiRoute(req, env, url) {
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== url.host) {
    return json({ error: "cross-origin request refused" }, 403);
  }
  if (url.pathname === "/api/ai/status") {
    return json(await status(env));
  }
  if (url.pathname !== "/api/ai/chat") return json({ error: "not found" }, 404);
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  if (limited(ip)) {
    return json({ error: "too many requests — give it a minute", code: "slow" }, 429);
  }

  let body;
  try {
    body = await req.json();
  } catch (e) {
    return json({ error: "bad json" }, 400);
  }
  if (!body || typeof body !== "object") return json({ error: "bad body" }, 400);

  const id = String(body.provider || "");
  const p = AI[id];
  if (!p || !env[p.env]) {
    return json(
      { error: "that AI provider is not connected on the server", code: "nocfg" },
      503
    );
  }
  // Only live models are ever dialled: for a free provider that list comes from
  // the provider itself, so a model saved by an older build — or one that has
  // just gone paid-only — can never turn into a dead end.
  let pool = p.models;
  if (p.free) {
    const live = await freeModels();
    if (live.length) pool = live;
  }
  let model = safeModel(body.model);
  if (!model || pool.indexOf(model) < 0) model = pool[0];
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), 58000);
  try {
    let out = null;
    let last = null;
    const soft = (e) => [402, 403, 404, 429, 500, 502, 503].includes(Number(e && e.status));
    // Try the chosen model, then each sibling at most once. A soft failure on a
    // single model should never turn into a dead end for the student.
    const order = [model].concat(pool.filter((m) => m !== model)).slice(0, 3);
    // A soft failure is often momentary — the free router answers 404 while its
    // pool refills and 429 at a short burst — so the list is walked twice. The
    // attempt budget keeps the worst case well inside the client's timeout.
    let attempts = 0;
    const t0 = Date.now();
    for (let pass = 0; pass < 3 && !out; pass++) {
      for (const m of order) {
        if (attempts >= 8 || Date.now() - t0 > 34000) break;
        attempts++;
        try {
          out = await callAI(p, env, m, body, ctl.signal);
          model = m;
          last = null;
          break;
        } catch (e) {
          last = e;
          if (!soft(e)) throw e;
          // a spent daily allowance is final for the day: no point retrying
          if (/per-day|free-models-per-day/i.test(String((e && e.message) || ""))) throw e;
        }
      }
      if (!out) await new Promise((r) => setTimeout(r, 500));
    }
    if (!out) throw last || new Error("the provider failed");
    return json({ text: out.text, provider: id, model });
  } catch (e) {
    if (e && e.name === "AbortError") {
      return json({ error: "the model took too long to answer", code: "timeout" }, 504);
    }
    const st = Number(e && e.status) || 502;
    const detail = String((e && e.message) || "");
    // A spent daily free allowance is not a rate spike: say so once, clearly.
    const daily = /per-day|free-models-per-day/i.test(detail);
    const map = {
      401: "the server key was rejected by the provider",
      403: "the provider refused the server key",
      404: "that model is not available right now — try again",
      429: "the provider is rate limited or out of quota",
    };
    return json(
      {
        error: daily
          ? "the free AI allowance for today is used up — the built-in lessons still work"
          : map[st] || (e && e.message) || "the provider failed",
        code: daily ? "daily" : "provider",
        status: st,
        // the provider's own words, so a busy free tier is not mistaken for a
        // broken app (never contains the key)
        detail: detail.slice(0, 240),
      },
      502
    );
  } finally {
    clearTimeout(to);
  }
}

const MANIFEST_JSON = JSON.stringify({
  name: "SKIPPER — Learn Smarter, Go Further",
  short_name: "SKIPPER",
  description: "Personalized learning, AI tutor, notes, flashcards, quizzes and study planner.",
  start_url: "/",
  scope: "/",
  display: "standalone",
  orientation: "portrait",
  background_color: "#FBF6EC",
  theme_color: "#FBF6EC",
  icons: [
    { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
  ],
});

const SERVICE_WORKER_JS = `const CACHE = "skipper-shell-v3";
const SHELL = ["/", "/skipper-manifest", "/icon-192.png", "/icon-512.png"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) {
    e.respondWith(fetch(req).catch(() => new Response(JSON.stringify({ error: "offline" }), { status: 503, headers: { "content-type": "application/json" } })));
    return;
  }
  /* Pages go to the network first so a new build is never masked by an old
     cached shell (a stale copy also carried a stale security nonce). */
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).then((res) => {
      if (res && res.status === 200) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    }).catch(() => caches.match(req).then((r) => r || caches.match("/"))));
    return;
  }
  e.respondWith(caches.match(req).then((cached) => {
    const net = fetch(req).then((res) => {
      if (res && res.status === 200 && res.type === "basic") {
        const clone = res.clone();
        caches.open(CACHE).then((c) => c.put(req, clone)).catch(() => {});
      }
      return res;
    }).catch(() => cached);
    return cached || net;
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ("focus" in c) return c.focus(); }
    return self.clients.openWindow("/");
  }));
});
`;


/* ---------------------------------------------------------------------------
   Authentication, bug reports, admin.
   ------------------------------------------------------------------------- */

const enc = new TextEncoder();
function b64(buf){return btoa(String.fromCharCode(...new Uint8Array(buf)))}
function unb64(s){const b=atob(s);const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u}
async function sha256Hex(text){const b=await crypto.subtle.digest("SHA-256",enc.encode(text));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}
async function hashPassword(password,saltBytes){
  const key=await crypto.subtle.importKey("raw",enc.encode(password),"PBKDF2",false,["deriveBits"]);
  const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt:saltBytes,iterations:100000,hash:"SHA-256"},key,256);
  return b64(bits);
}
function newToken(){const a=new Uint8Array(32);crypto.getRandomValues(a);return b64(a).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")}
function cookieToken(req){const c=req.headers.get("cookie")||"";const m=c.match(/(?:^|;\s*)skipper_session=([^;]+)/);return m?decodeURIComponent(m[1]):""}
async function getSessionUser(req,env){
  if(!env.DB) return null;
  await schema(env.DB);
  const raw=cookieToken(req);
  if(!raw) return null;
  const th=await sha256Hex(raw);
  const row=await env.DB.prepare("SELECT user_id, expires_at FROM sessions WHERE token_hash=?1").bind(th).first();
  if(!row) return null;
  if(Number(row.expires_at)<Date.now()) { await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?1").bind(th).run(); return null; }
  const u=await env.DB.prepare("SELECT id,email,name,role,status,created_at FROM users WHERE id=?1").bind(row.user_id).first();
  if(!u || u.status!=="active") return null;
  return u;
}
function isAdmin(u,env){
  if(!u || u.role!=="admin") return false;
  const list=String(env.ADMIN_EMAILS||"").split(",").map(s=>s.trim().toLowerCase()).filter(Boolean);
  if(list.length && list.indexOf(String(u.email).toLowerCase())<0) return false;
  return true;
}
async function logSecurity(env,type,ip,detail){
  if(!env.DB) return;
  try{ await schema(env.DB); await env.DB.prepare("INSERT INTO security_events (id,type,ip,detail,created_at) VALUES (?1,?2,?3,?4,?5)").bind(crypto.randomUUID(),type,ip||"",String(detail||"").slice(0,500),Date.now()).run(); }catch(e){}
}
function setCookie(headers,token,maxAge){
  headers.set("set-cookie","skipper_session="+encodeURIComponent(token)+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age="+maxAge);
}
function clearCookie(headers){
  headers.set("set-cookie","skipper_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
}

async function authRoute(req,env,url){
  if(!env.DB) return json({error:"auth not available"},503);
  await schema(env.DB);
  const ip=req.headers.get("cf-connecting-ip")||"unknown";
  const path=url.pathname;

  if(path==="/api/auth/status"){
    const u=await getSessionUser(req,env);
    return json({authenticated:!!u, user:u?{id:u.id,email:u.email,name:u.name,role:u.role}:null});
  }
  if(path==="/api/auth/register" && req.method==="POST"){
    if(limited(ip)) return json({error:"too many requests"},429);
    let body; try{body=await req.json()}catch(e){return json({error:"bad json"},400)}
    const email=String(body.email||"").trim().toLowerCase();
    const password=String(body.password||"");
    const name=String(body.name||"").trim().slice(0,80);
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({error:"invalid email"},400);
    if(password.length<8) return json({error:"password must be at least 8 characters"},400);
    if(!name) return json({error:"name required"},400);
    const existing=await env.DB.prepare("SELECT id FROM users WHERE email=?1").bind(email).first();
    if(existing) return json({error:"account already exists"},409);
    const salt=new Uint8Array(16); crypto.getRandomValues(salt);
    const ph=await hashPassword(password,salt);
    const id=crypto.randomUUID();
    const allow=String(env.ADMIN_EMAILS||"").split(",").map(s=>s.trim().toLowerCase()).filter(Boolean);
    const role=allow.includes(email)?"admin":"user";
    await env.DB.prepare("INSERT INTO users (id,email,name,pass_hash,salt,role,status,created_at) VALUES (?1,?2,?3,?4,?5,?6,'active',?7)").bind(id,email,name,ph,b64(salt),role,Date.now()).run();
    await logSecurity(env,"register",ip,email);
    const token=newToken(); const th=await sha256Hex(token);
    await env.DB.prepare("INSERT INTO sessions (token_hash,user_id,expires_at,created_at) VALUES (?1,?2,?3,?4)").bind(th,id,Date.now()+30*24*3600*1000,Date.now()).run();
    const h=new Headers({"content-type":"application/json; charset=utf-8","cache-control":"no-store"});
    setCookie(h,token,30*24*3600);
    return new Response(JSON.stringify({ok:true,user:{id,email,name,role}}),{status:200,headers:h});
  }
  if(path==="/api/auth/login" && req.method==="POST"){
    if(limited(ip)) return json({error:"too many requests"},429);
    let body; try{body=await req.json()}catch(e){return json({error:"bad json"},400)}
    const email=String(body.email||"").trim().toLowerCase();
    const password=String(body.password||"");
    const u=await env.DB.prepare("SELECT id,email,name,pass_hash,salt,role,status FROM users WHERE email=?1").bind(email).first();
    if(!u || u.status!=="active") { await logSecurity(env,"login_failed",ip,email); return json({error:"invalid credentials"},401); }
    const ph=await hashPassword(password,unb64(u.salt));
    if(ph!==u.pass_hash){ await logSecurity(env,"login_failed",ip,email); return json({error:"invalid credentials"},401); }
    const token=newToken(); const th=await sha256Hex(token);
    await env.DB.prepare("INSERT INTO sessions (token_hash,user_id,expires_at,created_at) VALUES (?1,?2,?3,?4)").bind(th,u.id,Date.now()+30*24*3600*1000,Date.now()).run();
    await logSecurity(env,"login",ip,email);
    const h=new Headers({"content-type":"application/json; charset=utf-8","cache-control":"no-store"});
    setCookie(h,token,30*24*3600);
    return new Response(JSON.stringify({ok:true,user:{id:u.id,email:u.email,name:u.name,role:u.role}}),{status:200,headers:h});
  }
  if(path==="/api/auth/logout" && req.method==="POST"){
    const raw=cookieToken(req);
    if(raw){const th=await sha256Hex(raw); await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?1").bind(th).run();}
    const h=new Headers({"content-type":"application/json; charset=utf-8","cache-control":"no-store"});
    clearCookie(h);
    return new Response(JSON.stringify({ok:true}),{status:200,headers:h});
  }
  if(path==="/api/auth/me"){
    const u=await getSessionUser(req,env);
    if(!u) return json({authenticated:false},401);
    return json({authenticated:true,user:{id:u.id,email:u.email,name:u.name,role:u.role,status:u.status}});
  }
  if(path==="/api/auth/account" && req.method==="DELETE"){
    const u=await getSessionUser(req,env);
    if(!u) return json({error:"unauthorized"},401);
    try{
      await env.DB.batch([
        env.DB.prepare("DELETE FROM memory_events WHERE user_id=?1").bind(u.id),
        env.DB.prepare("DELETE FROM memory_states WHERE user_id=?1").bind(u.id),
        env.DB.prepare("DELETE FROM memory_changes WHERE user_id=?1").bind(u.id),
        env.DB.prepare("DELETE FROM sessions WHERE user_id=?1").bind(u.id),
        env.DB.prepare("DELETE FROM users WHERE id=?1").bind(u.id),
      ]);
    }catch(e){ return json({error:"account delete failed"},500); }
    await logSecurity(env,"account_deleted",ip,u.email);
    const h=new Headers({"content-type":"application/json; charset=utf-8","cache-control":"no-store"});
    clearCookie(h);
    return new Response(JSON.stringify({ok:true}),{status:200,headers:h});
  }
  if(path==="/api/auth/reset-request" && req.method==="POST"){
    if(limited(ip)) return json({error:"too many requests"},429);
    let body; try{body=await req.json()}catch(e){return json({error:"bad json"},400)}
    const email=String(body.email||"").trim().toLowerCase();
    const u=await env.DB.prepare("SELECT id FROM users WHERE email=?1 AND status='active'").bind(email).first();
    if(u){
      const raw=newToken();
      const th=await sha256Hex(raw);
      await env.DB.prepare("INSERT INTO reset_tokens (token_hash,user_id,expires_at,used,created_at) VALUES (?1,?2,?3,0,?4)").bind(th,u.id,Date.now()+15*60*1000,Date.now()).run();
      await logSecurity(env,"reset_requested",ip,email);
      // Email delivery requires an email provider; if configured, send here.
      // Without a provider, the token is not delivered (no fake recovery).
    }
    return json({ok:true}); // never reveals whether email exists
  }
  if(path==="/api/auth/reset" && req.method==="POST"){
    if(limited(ip)) return json({error:"too many requests"},429);
    let body; try{body=await req.json()}catch(e){return json({error:"bad json"},400)}
    const raw=String(body.token||"");
    const newPassword=String(body.password||"");
    if(newPassword.length<8) return json({error:"password must be at least 8 characters"},400);
    const th=await sha256Hex(raw);
    const row=await env.DB.prepare("SELECT user_id,expires_at,used FROM reset_tokens WHERE token_hash=?1").bind(th).first();
    if(!row || row.used) return json({error:"invalid or expired token"},400);
    if(Number(row.expires_at)<Date.now()){ await env.DB.prepare("DELETE FROM reset_tokens WHERE token_hash=?1").bind(th).run(); return json({error:"invalid or expired token"},400); }
    const salt=new Uint8Array(16); crypto.getRandomValues(salt);
    const ph=await hashPassword(newPassword,salt);
    await env.DB.prepare("UPDATE users SET pass_hash=?1,salt=?2 WHERE id=?3").bind(ph,b64(salt),row.user_id).run();
    await env.DB.prepare("UPDATE reset_tokens SET used=1 WHERE token_hash=?1").bind(th).run();
    await env.DB.prepare("DELETE FROM sessions WHERE user_id=?1").bind(row.user_id).run();
    await logSecurity(env,"password_reset",ip,row.user_id);
    return json({ok:true});
  }
  if(path==="/api/auth/promote-admin" && req.method==="POST"){
    const u=await getSessionUser(req,env);
    if(!u) return json({error:"unauthorized"},401);
    let body; try{body=await req.json()}catch(e){return json({error:"bad json"},400)}
    const token=String(body.token||"");
    if(!env.ADMIN_BOOTSTRAP_TOKEN || token!==env.ADMIN_BOOTSTRAP_TOKEN) return json({error:"forbidden"},403);
    // only allow if no admin exists OR email in allowlist
    const cnt=await env.DB.prepare("SELECT COUNT(*) c FROM users WHERE role='admin'").first();
    const allow=String(env.ADMIN_EMAILS||"").split(",").map(s=>s.trim().toLowerCase()).filter(Boolean);
    if(cnt && cnt.c && !allow.includes(String(u.email).toLowerCase())) return json({error:"admin already provisioned"},403);
    await env.DB.prepare("UPDATE users SET role='admin' WHERE id=?1").bind(u.id).run();
    await logSecurity(env,"admin_promoted",req.headers.get("cf-connecting-ip")||"unknown",u.email);
    return json({ok:true,role:"admin"});
  }
  return json({error:"not found"},404);
}

async function bugRoute(req,env,url){
  if(!env.DB) return json({error:"unavailable"},503);
  await schema(env.DB);
  const ip=req.headers.get("cf-connecting-ip")||"unknown";
  const u=await getSessionUser(req,env);

  if(pathname(url)==="/api/bugs" && req.method==="POST"){
    if(limited(ip)) return json({error:"too many requests"},429);
    let body; try{body=await req.json()}catch(e){return json({error:"bad json"},400)}
    const category=String(body.category||"").slice(0,60);
    const feature=String(body.feature||"").slice(0,80);
    const severity=String(body.severity||"medium").slice(0,20);
    const description=String(body.description||"").trim().slice(0,4000);
    if(!category || !description) return json({error:"category and description required"},400);
    const id=crypto.randomUUID();
    const now=Date.now();
    await env.DB.prepare("INSERT INTO bug_reports (id,user_id,category,feature,severity,description,screenshot,status,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,'open',?8,?8)").bind(id,u?u.id:null,category,feature,severity,description,String(body.screenshot||"").slice(0,200000),now).run();
    await logSecurity(env,"bug_report",ip,category);
    return json({ok:true,id});
  }
  if(pathname(url)==="/api/bugs" && req.method==="GET"){
    if(!u || !isAdmin(u,env)) return json({error:"forbidden"},403);
    const statusFilter=url.searchParams.get("status");
    let q="SELECT id,user_id,category,feature,severity,description,status,admin_note,created_at,updated_at FROM bug_reports";
    const binds=[];
    if(statusFilter){q+=" WHERE status=?1";binds.push(statusFilter);}
    q+=" ORDER BY created_at DESC LIMIT 200";
    const stmt=binds.length?env.DB.prepare(q).bind(...binds):env.DB.prepare(q);
    const res=await stmt.all();
    return json({reports:res.results||[]});
  }
  const m=url.pathname.match(/^\/api\/bugs\/([^/]+)$/);
  if(m && req.method==="PATCH"){
    if(!u || !isAdmin(u,env)) return json({error:"forbidden"},403);
    let body; try{body=await req.json()}catch(e){return json({error:"bad json"},400)}
    const id=m[1];
    const status=body.status?String(body.status).slice(0,20):null;
    const note=body.admin_note!=null?String(body.admin_note).slice(0,4000):null;
    const now=Date.now();
    if(status && note!=null) await env.DB.prepare("UPDATE bug_reports SET status=?1,admin_note=?2,updated_at=?3 WHERE id=?4").bind(status,note,now,id).run();
    else if(status) await env.DB.prepare("UPDATE bug_reports SET status=?1,updated_at=?2 WHERE id=?3").bind(status,now,id).run();
    else if(note!=null) await env.DB.prepare("UPDATE bug_reports SET admin_note=?1,updated_at=?2 WHERE id=?3").bind(note,now,id).run();
    await env.DB.prepare("INSERT INTO admin_actions (id,admin_id,action,target,detail,created_at) VALUES (?1,?2,'bug_update',?3,?4,?5)").bind(crypto.randomUUID(),u.id,id,JSON.stringify({status,note}),now).run();
    return json({ok:true});
  }
  return json({error:"not found"},404);
}

function pathname(u){return u.pathname}

async function adminRoute(req,env,url){
  if(!env.DB) return json({error:"unavailable"},503);
  await schema(env.DB);
  const u=await getSessionUser(req,env);
  if(!u || !isAdmin(u,env)) return json({error:"forbidden"},403);
  const ip=req.headers.get("cf-connecting-ip")||"unknown";
  if(url.pathname==="/api/admin/stats"){
    const users=await env.DB.prepare("SELECT COUNT(*) c FROM users").first();
    const active=await env.DB.prepare("SELECT COUNT(*) c FROM users WHERE status='active'").first();
    const reports=await env.DB.prepare("SELECT COUNT(*) c FROM bug_reports").first();
    const open=await env.DB.prepare("SELECT COUNT(*) c FROM bug_reports WHERE status='open'").first();
    const events=await env.DB.prepare("SELECT COUNT(*) c FROM security_events").first();
    return json({users:users.c,active:active.c,reports:reports.c,openReports:open.c,events:events.c});
  }
  if(url.pathname==="/api/admin/users"){
    const q=url.searchParams.get("q")||"";
    let stmt=q?env.DB.prepare("SELECT id,email,name,role,status,created_at FROM users WHERE email LIKE ?1 OR name LIKE ?1 ORDER BY created_at DESC LIMIT 200").bind("%"+q+"%"):env.DB.prepare("SELECT id,email,name,role,status,created_at FROM users ORDER BY created_at DESC LIMIT 200");
    const res=await stmt.all();
    return json({users:res.results||[]});
  }
  const um=url.pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
  if(um && req.method==="PATCH"){
    let body; try{body=await req.json()}catch(e){return json({error:"bad json"},400)}
    const id=um[1];
    const status=body.status?String(body.status).slice(0,20):null;
    if(status==="active"||status==="suspended"){
      await env.DB.prepare("UPDATE users SET status=?1 WHERE id=?2").bind(status,id).run();
      await env.DB.prepare("INSERT INTO admin_actions (id,admin_id,action,target,detail,created_at) VALUES (?1,?2,'user_status',?3,?4,?5)").bind(crypto.randomUUID(),u.id,id,JSON.stringify({status}),Date.now()).run();
      await logSecurity(env,"admin_user_status",ip,id+"->"+status);
    }
    return json({ok:true});
  }
  if(url.pathname==="/api/admin/security-events"){
    const res=await env.DB.prepare("SELECT id,type,ip,detail,created_at FROM security_events ORDER BY created_at DESC LIMIT 200").all();
    return json({events:res.results||[]});
  }
  return json({error:"not found"},404);
}


/* ---------------------------------------------------------------------------
   Smart Memory cloud sync (authenticated, per-user, additive to legacy sync).
   ------------------------------------------------------------------------- */
const MRL = new Map();
function memoryLimited(uid) {
  const now = Date.now();
  const row = MRL.get(uid) || { n: 0, t: now };
  if (now - row.t > 60000) { row.n = 0; row.t = now; }
  row.n++;
  MRL.set(uid, row);
  if (MRL.size > 1000) MRL.clear();
  return row.n > 120;
}
function memoryEnabled(env) {
  const v = String(env.MEMORY_SYNC_ENABLED || "").toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}
function memoryCursor(uid, seq) {
  return "m1." + encodeURIComponent(uid) + "." + String(Math.max(0, Math.floor(Number(seq) || 0)));
}
function parseMemoryCursor(uid, token) {
  if (token === undefined || token === null || token === "") return { ok: true, since: 0 };
  if (typeof token !== "string") return { ok: false };
  const m = /^m1\.([^.]+)\.(\d{1,16})$/.exec(token);
  if (!m) return { ok: false };
  let who;
  try { who = decodeURIComponent(m[1]); } catch (e) { return { ok: false }; }
  if (who !== uid) return { ok: false };
  const n = Number(m[2]);
  if (!Number.isSafeInteger(n) || n < 0) return { ok: false };
  return { ok: true, since: n };
}
function memoryCsrfOK(req, url) {
  const origin = req.headers.get("origin");
  if (origin) return origin === url.origin;
  const ref = req.headers.get("referer");
  if (ref) { try { return new URL(ref).origin === url.origin; } catch (e) { return false; } }
  if (req.headers.get("sec-fetch-site") === "same-origin") return true;
  return false;
}
function mxSafeStr(v, max, min) {
  if (typeof v !== "string") return null;
  const n = v.length;
  if (n < (min || 0) || n > max) return null;
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)) return null;
  return v;
}
function mxNum(v, min, max) {
  return (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max) ? v : null;
}
function cleanMxState(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const ease = mxNum(raw.ease, 1.3, 2.8);
  const interval = mxNum(raw.interval, 0, 3650);
  const due = mxNum(raw.due, 0, MAX_MEMORY_TIME);
  const reps = mxNum(raw.reps, 0, 10000000);
  const lapses = mxNum(raw.lapses, 0, 10000000);
  const reviews = mxNum(raw.reviews, 0, 10000000);
  const lastReviewedAt = mxNum(raw.lastReviewedAt, 0, MAX_MEMORY_TIME);
  const createdAt = mxNum(raw.createdAt, 0, MAX_MEMORY_TIME);
  const updatedAt = mxNum(raw.updatedAt, 0, MAX_MEMORY_TIME);
  if (ease === null || interval === null || due === null || reps === null || lapses === null || reviews === null || lastReviewedAt === null || createdAt === null || updatedAt === null) return null;
  if (!Number.isInteger(reps) || !Number.isInteger(lapses) || !Number.isInteger(reviews)) return null;
  if (!MEMORY_STATES[raw.state]) return null;
  const id = mxSafeStr(raw.id == null ? "" : raw.id, 200, 0);
  const deckId = mxSafeStr(raw.deckId == null ? "" : raw.deckId, 200, 0);
  const deckTitle = mxSafeStr(raw.deckTitle == null ? "" : raw.deckTitle, 200, 0);
  const preview = mxSafeStr(raw.preview == null ? "" : raw.preview, 120, 0);
  if (id === null || deckId === null || deckTitle === null || preview === null) return null;
  const lastRating = raw.lastRating == null ? "" : raw.lastRating;
  if (lastRating !== "" && !MEMORY_RATINGS[lastRating]) return null;
  return { id, deckId, deckTitle, preview, ease, interval, due, reps, lapses, reviews, lastRating, lastReviewedAt, state: raw.state, createdAt, updatedAt };
}
function cleanMxEvent(raw, deviceId) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(String(raw.eventId || ""))) return null;
  if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(deviceId)) return null;
  const cardKey = mxSafeStr(raw.cardKey, 400, 1);
  if (cardKey === null) return null;
  const cardId = mxSafeStr(raw.cardId == null ? "" : raw.cardId, 200, 0);
  const deckId = mxSafeStr(raw.deckId == null ? "" : raw.deckId, 200, 0);
  const deckTitle = mxSafeStr(raw.deckTitle == null ? "" : raw.deckTitle, 200, 0);
  const preview = mxSafeStr(raw.preview == null ? "" : raw.preview, 120, 0);
  if (cardId === null || deckId === null || deckTitle === null || preview === null) return null;
  const t = mxNum(raw.t, 0, MAX_MEMORY_TIME);
  if (t === null || !Number.isInteger(t)) return null;
  const rating = raw.rating;
  const r = MEMORY_RATINGS[rating];
  if (!r) return null;
  if (raw.r !== undefined && raw.r !== null && Number(raw.r) !== r) return null;
  const mode = raw.mode == null ? "review" : raw.mode;
  if (typeof mode !== "string" || !/^[a-z][a-z0-9_-]{0,31}$/.test(mode)) return null;
  const prevInterval = mxNum(raw.prevInterval == null ? 0 : raw.prevInterval, 0, 3650);
  const interval = mxNum(raw.interval == null ? 0 : raw.interval, 0, 3650);
  const ease = mxNum(raw.ease == null ? 2.5 : raw.ease, 1.3, 2.8);
  const due = mxNum(raw.due == null ? 0 : raw.due, 0, MAX_MEMORY_TIME);
  if (prevInterval === null || interval === null || ease === null || due === null) return null;
  if (raw.historyOnly !== undefined && typeof raw.historyOnly !== "boolean") return null;
  const historyOnly = raw.historyOnly === true;
  let state = null;
  if (!historyOnly) {
    state = cleanMxState(raw.state);
    if (!state) return null;
  }
  return { eventId: raw.eventId, cardKey, cardId, deckId, deckTitle, preview, t, rating, r, mode, prevInterval, interval, ease, due, historyOnly, state };
}
function cleanMxSeed(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const cardKey = mxSafeStr(raw.cardKey, 400, 1);
  if (cardKey === null) return null;
  const state = cleanMxState(raw.state);
  if (!state) return null;
  const cardId = mxSafeStr(raw.cardId == null ? state.id : raw.cardId, 200, 0);
  const deckId = mxSafeStr(raw.deckId == null ? state.deckId : raw.deckId, 200, 0);
  const deckTitle = mxSafeStr(raw.deckTitle == null ? state.deckTitle : raw.deckTitle, 200, 0);
  const preview = mxSafeStr(raw.preview == null ? state.preview : raw.preview, 120, 0);
  if (cardId === null || deckId === null || deckTitle === null || preview === null) return null;
  return { cardKey, cardId, deckId, deckTitle, preview, state };
}
async function readMemoryChanges(db, uid, since, limit) {
  const rowsRes = await db.prepare("SELECT seq, kind, ref FROM memory_changes WHERE user_id=?1 AND seq>?2 ORDER BY seq ASC LIMIT ?3").bind(uid, since, limit + 1).all();
  let rows = (rowsRes && rowsRes.results) || [];
  const hasMore = rows.length > limit;
  if (hasMore) rows = rows.slice(0, limit);
  const next = rows.length ? Number(rows[rows.length - 1].seq) : since;
  const evRes = await db.prepare("SELECT event_id,device_id,card_key,card_id,deck_id,deck_title,preview,t,rating,r,mode,prev_interval,interval,ease,due,history_only,change_seq,received_at FROM memory_events WHERE user_id=?1 AND change_seq>?2 AND change_seq<=?3 ORDER BY change_seq ASC, event_id ASC").bind(uid, since, next).all();
  const stRes = await db.prepare("SELECT card_key,card_id,deck_id,deck_title,preview,state_json,winner_seq,last_reviewed_at,updated_at,change_seq FROM memory_states WHERE user_id=?1 AND change_seq>?2 AND change_seq<=?3 ORDER BY change_seq ASC, card_key ASC").bind(uid, since, next).all();
  const events = ((evRes && evRes.results) || []).map((e) => ({
    eventId: e.event_id, deviceId: e.device_id, cardKey: e.card_key, cardId: e.card_id || "",
    deckId: e.deck_id || "", deckTitle: e.deck_title || "", preview: e.preview || "",
    t: Number(e.t), rating: e.rating, r: Number(e.r), mode: e.mode || "review",
    prevInterval: Number(e.prev_interval) || 0, interval: Number(e.interval) || 0,
    ease: Number(e.ease) || 0, due: Number(e.due) || 0,
    historyOnly: !!Number(e.history_only), changeSeq: Number(e.change_seq), receivedAt: Number(e.received_at),
  }));
  const states = [];
  ((stRes && stRes.results) || []).forEach((s) => {
    let st = null;
    try { st = JSON.parse(s.state_json); } catch (e) { st = null; }
    if (!st || typeof st !== "object") return;
    states.push({
      cardKey: s.card_key, cardId: s.card_id || "", deckId: s.deck_id || "",
      deckTitle: s.deck_title || "", preview: s.preview || "", state: st,
      winnerSeq: Number(s.winner_seq) || 0, changeSeq: Number(s.change_seq) || 0,
      lastReviewedAt: Number(s.last_reviewed_at) || 0, updatedAt: Number(s.updated_at) || 0,
    });
  });
  return { ok: true, cursor: memoryCursor(uid, next), hasMore, events, states, serverTime: Date.now() };
}
async function memoryRoute(req, env, url) {
  if (!memoryEnabled(env)) return json({ error: "memory sync is disabled", code: "disabled" }, 503);
  if (!env.DB) return json({ error: "memory sync is not available" }, 503);
  await schema(env.DB);
  const u = await getSessionUser(req, env);
  if (!u) return json({ error: "unauthorized" }, 401);
  if (memoryLimited(u.id)) return json({ error: "too many requests" }, 429);
  if (url.pathname === "/api/memory/sync/summary" && req.method === "GET") {
    const ev = await env.DB.prepare("SELECT COUNT(*) AS c FROM memory_events WHERE user_id=?1").bind(u.id).first();
    const st = await env.DB.prepare("SELECT COUNT(*) AS c FROM memory_states WHERE user_id=?1").bind(u.id).first();
    const ch = await env.DB.prepare("SELECT COUNT(*) AS c, COALESCE(MAX(seq),0) AS m, COALESCE(MAX(created_at),0) AS t FROM memory_changes WHERE user_id=?1").bind(u.id).first();
    return json({ ok: true, enabled: true, cloud: { states: Number(st ? st.c : 0), events: Number(ev ? ev.c : 0), changes: Number(ch ? ch.c : 0), cursor: memoryCursor(u.id, Number(ch ? ch.m : 0)), lastChangedAt: Number(ch ? ch.t : 0) }, serverTime: Date.now() });
  }
  if (url.pathname === "/api/memory/sync" && req.method === "GET") {
    const cur = parseMemoryCursor(u.id, url.searchParams.get("since"));
    if (!cur.ok) return json({ error: "invalid cursor", code: "invalid_cursor" }, 400);
    let limit = Number(url.searchParams.get("limit") || MAX_MEMORY_CURSOR_ROWS);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_MEMORY_CURSOR_ROWS) return json({ error: "invalid limit" }, 400);
    return json(await readMemoryChanges(env.DB, u.id, cur.since, limit));
  }
  if (url.pathname === "/api/memory/sync" && req.method === "POST") {
    if (!memoryCsrfOK(req, url)) return json({ error: "forbidden origin", code: "csrf" }, 403);
    if (!String(req.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) return json({ error: "json content-type required" }, 415);
    const len = Number(req.headers.get("content-length") || 0);
    if (len > MAX_MEMORY_BODY) return json({ error: "too large" }, 413);
    let raw;
    try { raw = await req.text(); } catch (e) { return json({ error: "bad body" }, 400); }
    if (raw.length > MAX_MEMORY_BODY) return json({ error: "too large" }, 413);
    let body;
    try { body = JSON.parse(raw); } catch (e) { return json({ error: "bad json" }, 400); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "bad body" }, 400);
    const cur = parseMemoryCursor(u.id, body.since);
    if (!cur.ok) return json({ error: "invalid cursor", code: "invalid_cursor" }, 400);
    const deviceId = String(body.deviceId || "");
    if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(deviceId)) return json({ error: "invalid device id" }, 400);
    const inEvents = body.events === undefined ? [] : body.events;
    const inStates = body.states === undefined ? [] : body.states;
    if (!Array.isArray(inEvents) || !Array.isArray(inStates)) return json({ error: "events and states must be arrays" }, 400);
    if (inEvents.length > MAX_MEMORY_EVENTS) return json({ error: "too many events" }, 400);
    if (inStates.length > MAX_MEMORY_STATES) return json({ error: "too many states" }, 400);
    const events = [];
    const seenEv = new Map();
    for (let i = 0; i < inEvents.length; i++) {
      const ev = cleanMxEvent(inEvents[i], deviceId);
      if (!ev) return json({ error: "invalid event at index " + i }, 400);
      const sig = [ev.cardKey, ev.t, ev.rating, ev.historyOnly ? 1 : 0].join("|");
      if (seenEv.has(ev.eventId)) {
        if (seenEv.get(ev.eventId) !== sig) return json({ error: "conflicting event id", code: "event_conflict", eventId: ev.eventId }, 409);
        continue;
      }
      seenEv.set(ev.eventId, sig);
      events.push(ev);
    }
    const states = [];
    const seenSt = new Set();
    for (let i = 0; i < inStates.length; i++) {
      const sd = cleanMxSeed(inStates[i]);
      if (!sd) return json({ error: "invalid state at index " + i }, 400);
      if (seenSt.has(sd.cardKey)) continue;
      seenSt.add(sd.cardKey);
      states.push(sd);
    }
    for (const ev of events) {
      const ex = await env.DB.prepare("SELECT card_key,t,rating,history_only FROM memory_events WHERE user_id=?1 AND event_id=?2").bind(u.id, ev.eventId).first();
      if (ex) {
        if (String(ex.card_key) !== ev.cardKey || Number(ex.t) !== ev.t || ex.rating !== ev.rating || Number(ex.history_only) !== (ev.historyOnly ? 1 : 0)) {
          return json({ error: "event id conflict", code: "event_conflict", eventId: ev.eventId }, 409);
        }
      }
    }
    const stmts = [];
    const now = Date.now();
    const db = env.DB;
    for (const ev of events) {
      stmts.push(db.prepare("INSERT OR IGNORE INTO memory_changes (user_id,kind,ref,created_at) VALUES (?1,'event',?2,?3)").bind(u.id, ev.eventId, now));
      stmts.push(db.prepare("INSERT OR IGNORE INTO memory_events (user_id,event_id,device_id,card_key,card_id,deck_id,deck_title,preview,t,rating,r,mode,prev_interval,interval,ease,due,state_json,history_only,received_at,change_seq) SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,COALESCE((SELECT seq FROM memory_changes WHERE user_id=?1 AND kind='event' AND ref=?2),0)").bind(u.id, ev.eventId, deviceId, ev.cardKey, ev.cardId, ev.deckId, ev.deckTitle, ev.preview, ev.t, ev.rating, ev.r, ev.mode, ev.prevInterval, ev.interval, ev.ease, ev.due, ev.state ? JSON.stringify(ev.state) : null, ev.historyOnly ? 1 : 0, now));
      if (!ev.historyOnly) {
        stmts.push(db.prepare("INSERT INTO memory_states (user_id,card_key,card_id,deck_id,deck_title,preview,state_json,winner_seq,last_reviewed_at,updated_at,change_seq) SELECT e.user_id,e.card_key,e.card_id,e.deck_id,e.deck_title,e.preview,e.state_json,e.change_seq,e.t,?3,e.change_seq FROM memory_events e WHERE e.user_id=?1 AND e.event_id=?2 AND e.history_only=0 AND e.state_json IS NOT NULL ON CONFLICT(user_id,card_key) DO UPDATE SET card_id=excluded.card_id,deck_id=excluded.deck_id,deck_title=excluded.deck_title,preview=excluded.preview,state_json=excluded.state_json,winner_seq=excluded.winner_seq,last_reviewed_at=excluded.last_reviewed_at,updated_at=excluded.updated_at,change_seq=excluded.change_seq WHERE excluded.winner_seq > memory_states.winner_seq").bind(u.id, ev.eventId, now));
      }
    }
    for (const sd of states) {
      const sj = JSON.stringify(sd.state);
      stmts.push(db.prepare("INSERT OR IGNORE INTO memory_changes (user_id,kind,ref,created_at) VALUES (?1,'seed',?2,?3)").bind(u.id, sd.cardKey, now));
      stmts.push(db.prepare("INSERT OR IGNORE INTO memory_states (user_id,card_key,card_id,deck_id,deck_title,preview,state_json,winner_seq,last_reviewed_at,updated_at,change_seq) SELECT ?1,?2,?3,?4,?5,?6,?7,COALESCE((SELECT seq FROM memory_changes WHERE user_id=?1 AND kind='seed' AND ref=?2),0),?8,?9,COALESCE((SELECT seq FROM memory_changes WHERE user_id=?1 AND kind='seed' AND ref=?2),0) WHERE NOT EXISTS (SELECT 1 FROM memory_states WHERE user_id=?1 AND card_key=?2)").bind(u.id, sd.cardKey, sd.cardId, sd.deckId, sd.deckTitle, sd.preview, sj, sd.state.lastReviewedAt, now));
    }
    if (stmts.length) await db.batch(stmts);
    const out = await readMemoryChanges(db, u.id, cur.since, MAX_MEMORY_CURSOR_ROWS);
    out.ackEventIds = events.map((e) => e.eventId);
    out.ackStateKeys = states.map((s) => s.cardKey);
    return json(out);
  }
  return json({ error: "not found" }, url.pathname === "/api/memory/sync" ? 405 : 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/sync/")) {
      try {
        return await sync(request, env, url);
      } catch (e) {
        return json({ error: "sync failed" }, 500);
      }
    }
    if (url.pathname.startsWith("/api/memory/")) {
      try {
        return await memoryRoute(request, env, url);
      } catch (e) {
        return json({ error: "memory sync failed" }, 500);
      }
    }
    if (url.pathname.startsWith("/api/auth/")) {
      return await authRoute(request, env, url);
    }
    if (url.pathname.startsWith("/api/bugs")) {
      return await bugRoute(request, env, url);
    }
    if (url.pathname.startsWith("/api/admin/")) {
      return await adminRoute(request, env, url);
    }
    if (url.pathname.startsWith("/api/ai/")) {
      return await aiRoute(request, env, url);
    }
    // PWA shell: served by the Worker so installs work on every environment.
    if (url.pathname === "/skipper-manifest" || url.pathname === "/skipper-manifest.json") {
      return new Response(MANIFEST_JSON, {
        headers: { "content-type": "application/manifest+json; charset=utf-8", "cache-control": "no-cache" },
      });
    }
    if (url.pathname === "/skipper-reg" || url.pathname === "/skipper-reg.js") {
      return new Response(SERVICE_WORKER_JS, {
        headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-cache" },
      });
    }
    const res = await env.ASSETS.fetch(request);
    const ct = res.headers.get("content-type") || "";
    const h = new Headers(res.headers);
    h.set("x-content-type-options","nosniff");
    h.set("x-frame-options","SAMEORIGIN");
    h.set("referrer-policy","strict-origin-when-cross-origin");
    h.set("permissions-policy","camera=(), microphone=(), geolocation=()");
    if (ct.includes("text/html")) {
      const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
      let html = await res.text();
      html = html.replace(/<script(?![^>]*\bnonce=)/gi, '<script nonce="' + nonce + '"');
      html = html.replace(/<style(?![^>]*\bnonce=)/gi, '<style nonce="' + nonce + '"');
      const csp = "default-src 'self'; script-src 'self' 'nonce-" + nonce + "' 'unsafe-eval' https://accounts.google.com https://cdn.jsdelivr.net blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob: https:; media-src 'self' blob: data:; connect-src 'self' https: blob:; frame-src 'self' blob: https://accounts.google.com; object-src 'none'; base-uri 'self'; frame-ancestors 'self';";
      h.set("content-security-policy", csp);
      return new Response(html, {status:res.status, statusText:res.statusText, headers:h});
    }
    return new Response(res.body, {status:res.status, statusText:res.statusText, headers:h});
  },
};
