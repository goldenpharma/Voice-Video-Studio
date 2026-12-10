// Tiny stand-in for Supabase Auth + REST + Storage, used only by the Playwright smoke tests.
// Run: node tests/e2e/fake-supabase.mjs <port> <role>
// Keeps rows in memory (reset on restart) and understands the small part of PostgREST the studio uses.
import http from "node:http";
import { randomUUID } from "node:crypto";

const port = Number(process.argv[2] ?? 54399);
const role = process.argv[3] ?? "owner";
const user = { id: "00000000-0000-4000-8000-000000000001", aud: "authenticated", role: "authenticated", email: "owner@example.com" };

function channel(slug, name, extra) {
  const row = {
    id: randomUUID(),
    slug,
    name,
    handle: "",
    youtube_channel_id: null,
    language: "en-US",
    made_for_kids: false,
    altered_content: "yes",
    default_look: "doodle",
    script_rules: "",
    title_pattern: "",
    title_max_chars: 90,
    title_must_include: [],
    chapter_rules: "",
    min_length_seconds: 480,
    target_min_seconds: 480,
    target_max_seconds: 900,
    min_words: null,
    words_per_minute: 179,
    brand_terms: [],
    default_voice_id: null,
    default_voice_note: "",
    voice_usually_uploaded: false,
    category_id: 28,
    schedule_time_ist: "00:00:00",
    default_tags: [],
    description_footer: "",
    competitors: [],
    competitor_rules: { faceless_only: true, max_channel_age_months: 15, english_us_only: true, face_channels: [] },
    notes: "",
    created_at: "2026-12-09T00:00:00Z",
    updated_at: "2026-12-09T00:00:00Z",
    updated_by: null,
    ...extra,
  };
  const seed = { ...row };
  for (const k of ["id", "slug", "sort", "created_at", "updated_at", "updated_by"]) delete seed[k];
  return { ...row, seed };
}

const tables = {
  members: [
    { id: "10000000-0000-4000-8000-000000000001", email: "owner@example.com", display_name: "Sidfiy", role, user_id: user.id, active: true, created_at: "2026-12-09T00:00:00Z" },
    { id: "10000000-0000-4000-8000-000000000002", email: "faizan@example.com", display_name: "Faizan", role: "editor", user_id: null, active: true, created_at: "2026-12-09T01:00:00Z" },
  ],
  channels: [
    channel("handset-graveyard", "Handset Graveyard", {
      handle: "@handsetgraveyard",
      youtube_channel_id: "UCSKdlkmKyOKEVj0amwNn83w",
      title_pattern: "Every [DEAD / FAILED / WORST] [group] Explained in N Minutes",
      target_max_seconds: 720,
      brand_terms: ["iDEN", "Cingular", "Amp'd"],
      default_voice_note: "Caspian (made in Decible, uploaded)",
      voice_usually_uploaded: true,
      sort: 1,
    }),
    channel("prompt-to-frame", "Prompt To Frame", { handle: "@prompttoframes", default_look: "cards", min_words: 2200, target_max_seconds: 1800, sort: 2 }),
    channel("the-vanishing-road", "The Vanishing Road", { handle: "@thevanishingroad", default_look: "maps", category_id: 27, sort: 3 }),
    channel("golden-pharma", "Golden Pharma", { language: "ta", altered_content: "if_ai_narration", default_look: "cards", min_length_seconds: 60, target_min_seconds: 60, target_max_seconds: 600, category_id: 22, sort: 4 }),
    channel("computer-world", "Computer World", { language: "ta", altered_content: "if_ai_narration", default_look: "cards", min_length_seconds: 60, target_min_seconds: 60, target_max_seconds: 600, category_id: 27, sort: 5 }),
  ],
  projects: [],
  project_steps: [],
  project_activity: [],
  approvals: [],
  media_files: [],
  settings: [],
  // Phase 4: a few seeded voices (the real seeds are in the migration).
  voices: [
    voice("20000000-0000-4000-8000-000000000001", "kokoro", "af_heart", "Heart", "Warm narrator", "American", "Documentary"),
    voice("20000000-0000-4000-8000-000000000002", "kokoro", "am_michael", "Michael", "Deep storyteller", "American", "Storytelling"),
    voice("20000000-0000-4000-8000-000000000003", "google_chirp", "en-US-Chirp3-HD-Kore", "Kore", "Clear announcer", "American", "Announcer", { is_paid: true }),
    voice("20000000-0000-4000-8000-000000000004", "sarvam", "anushka", "Anushka", "Friendly", "Indian", "Tamil", { is_paid: true, language: "ta" }),
  ],
  voice_favourites: [],
  voice_takes: [],
  voice_chunks: [],
  pronunciations: [],
  // Phase 5: voiceover check, timings, chapters, subtitles and caption styles.
  voiceovers: [],
  transcripts: [],
  alignments: [],
  chapters: [],
  subtitle_texts: [],
  // Phase 6: research and fact check.
  research_sessions: [],
  research_runs: [],
  competitor_videos: [],
  fact_items: [],
  project_titles: [],
  // Phase 11: the 11 house styles for AI pictures (the real seeds are in the migration), prices and AI requests.
  style_presets: [
    { id: "40000000-0000-4000-8000-000000000001", slug: "paper-marker", name: "Paper Marker", wording: "clean black marker drawing on off-white paper, even line weight, simple shapes, one red accent, lots of empty space", seed_wording: "clean black marker drawing on off-white paper, even line weight, simple shapes, one red accent, lots of empty space", sample_path: null, enabled: true, sort: 1 },
    { id: "40000000-0000-4000-8000-000000000002", slug: "quick-scribble", name: "Quick Scribble", wording: "loose fast pen scribble, sketchy overlapping lines, unfinished edges, white background, playful", seed_wording: "loose fast pen scribble, sketchy overlapping lines, unfinished edges, white background, playful", sample_path: null, enabled: true, sort: 2 },
    { id: "40000000-0000-4000-8000-000000000003", slug: "cafe-ballpoint", name: "Cafe Ballpoint", wording: "blue ballpoint pen sketch on a textured paper napkin, light creases, casual hand-drawn diagram feel", seed_wording: "blue ballpoint pen sketch on a textured paper napkin, light creases, casual hand-drawn diagram feel", sample_path: null, enabled: true, sort: 3 },
    { id: "40000000-0000-4000-8000-000000000004", slug: "wax-pastel", name: "Wax Pastel", wording: "soft wax crayon texture, warm muted colours, visible paper grain, gentle rounded shapes", seed_wording: "soft wax crayon texture, warm muted colours, visible paper grain, gentle rounded shapes", sample_path: null, enabled: true, sort: 4 },
    { id: "40000000-0000-4000-8000-000000000005", slug: "flat-poster", name: "Flat Poster", wording: "flat vector illustration, limited palette, crisp geometric shapes, dry understated composition, no gradients", seed_wording: "flat vector illustration, limited palette, crisp geometric shapes, dry understated composition, no gradients", sample_path: null, enabled: true, sort: 5 },
    { id: "40000000-0000-4000-8000-000000000006", slug: "inside-view", name: "Inside View", wording: "technical cutaway illustration showing inner parts in layers, thin outlines, labelled-diagram feel without any text", seed_wording: "technical cutaway illustration showing inner parts in layers, thin outlines, labelled-diagram feel without any text", sample_path: null, enabled: true, sort: 6 },
    { id: "40000000-0000-4000-8000-000000000007", slug: "explorers-notebook", name: "Explorer's Notebook", wording: "naturalist field-notebook page, ink and watercolour wash, aged paper, careful observational drawing", seed_wording: "naturalist field-notebook page, ink and watercolour wash, aged paper, careful observational drawing", sample_path: null, enabled: true, sort: 7 },
    { id: "40000000-0000-4000-8000-000000000008", slug: "gouache-stage", name: "Gouache Stage", wording: "painted theatre backdrop in gouache, bold flat brush strokes, deep perspective, dramatic simple lighting", seed_wording: "painted theatre backdrop in gouache, bold flat brush strokes, deep perspective, dramatic simple lighting", sample_path: null, enabled: true, sort: 8 },
    { id: "40000000-0000-4000-8000-000000000009", slug: "dusk-cinema", name: "Dusk Cinema", wording: "cinematic digital painting, wide shot, moody dusk light, rich atmosphere, film-still composition", seed_wording: "cinematic digital painting, wide shot, moody dusk light, rich atmosphere, film-still composition", sample_path: null, enabled: true, sort: 9 },
    { id: "40000000-0000-4000-8000-000000000010", slug: "bold-panel", name: "Bold Panel", wording: "graphic-novel panel, heavy black inks, strong shadows, halftone dots, dynamic angle", seed_wording: "graphic-novel panel, heavy black inks, strong shadows, halftone dots, dynamic angle", sample_path: null, enabled: true, sort: 10 },
    { id: "40000000-0000-4000-8000-000000000011", slug: "toy-block", name: "Toy Block", wording: "chunky rounded cartoon, thick outlines, bright saturated colours, simple toy-like forms", seed_wording: "chunky rounded cartoon, thick outlines, bright saturated colours, simple toy-like forms", sample_path: null, enabled: true, sort: 11 },
  ],
  price_table: [
    { key: "runpod.image", label: "RunPod AI picture", unit_label: "picture", meter: "paid", price_usd: 0.005, price_inr: null, free_units_per_month: 0, unit: "picture", updated_at: "2026-12-09T00:00:00.000Z", updated_by: null },
    { key: "runpod.video_second", label: "RunPod AI clip", unit_label: "second", meter: "paid", price_usd: 0.06, price_inr: null, free_units_per_month: 0, unit: "second", updated_at: "2026-12-09T00:00:00.000Z", updated_by: null },
  ],
  ai_generations: [],
  caption_styles: [
    captionStyle("30000000-0000-4000-8000-000000000001", "clean-bar", "Clean bar", { mode: "line", sizes: { S: 40, M: 50, L: 62 }, color: "#FFFFFF", highlight: null, box: { color: "#18181C", opacity: 0.62 }, position: "bottom", words_per_cue: 8, uppercase: false }, 1),
    captionStyle("30000000-0000-4000-8000-000000000002", "bold-pop", "Bold pop", { mode: "pop", sizes: { S: 58, M: 72, L: 90 }, color: "#FFFFFF", highlight: "#D03F2D", outline: { color: "#000000", width: 6 }, position: "middle", words_per_cue: 3, uppercase: true }, 2),
    captionStyle("30000000-0000-4000-8000-000000000003", "big-outline", "Big outline", { mode: "line", sizes: { S: 60, M: 76, L: 96 }, color: "#FFFFFF", outline: { color: "#000000", width: 8 }, position: "bottom", words_per_cue: 5, uppercase: false }, 3),
    captionStyle("30000000-0000-4000-8000-000000000004", "typewriter", "Typewriter", { mode: "typewriter", sizes: { S: 40, M: 50, L: 62 }, color: "#FFFFFF", outline: { color: "#000000", width: 4 }, position: "bottom", words_per_cue: 8, uppercase: false }, 4),
  ],
};

function captionStyle(id, slug, name, config, sort) {
  return { id, slug, name, config, builtin: true, created_at: `2026-12-09T00:00:0${sort}Z` };
}

function voice(id, provider, pvid, name, style, accent, category, extra = {}) {
  return {
    id,
    provider,
    provider_voice_id: pvid,
    name,
    style,
    accent,
    language: "en-US",
    category,
    is_paid: false,
    is_clone: false,
    sample_path: null,
    preview_path: null,
    consent_text: null,
    consent_by: null,
    consent_at: null,
    default_settings: {},
    enabled: true,
    created_by: null,
    created_at: "2026-12-09T00:00:00Z",
    ...extra,
  };
}
const objects = new Set();
/** Bytes of uploaded files (only kept when an upload carries them), so signed GETs can serve the real file. */
const bytes = new Map();

/** The file inside a multipart/form-data body (the storage client sends small files that way), else the raw body. */
function uploadedBytes(req, raw) {
  const type = String(req.headers["content-type"] ?? "");
  const m = type.match(/boundary=(?:"([^"]+)"|([^;]+))/);
  if (!type.startsWith("multipart/form-data") || !m) return raw;
  const boundary = Buffer.from(`--${m[1] ?? m[2]}`);
  // supabase-js sends "cacheControl" first and the file after it: keep the part that carries the file.
  let at = raw.indexOf(boundary);
  let last = null;
  while (at >= 0) {
    const headEnd = raw.indexOf(Buffer.from("\r\n\r\n"), at);
    if (headEnd < 0) break;
    const head = raw.subarray(at, headEnd).toString();
    const next = raw.indexOf(Buffer.from(`\r\n${boundary.toString()}`), headEnd + 4);
    const part = raw.subarray(headEnd + 4, next < 0 ? raw.length : next);
    if (/filename=|content-type:/i.test(head.split("\r\n").slice(1).join("\n"))) return part;
    last = part;
    if (next < 0) break;
    at = next + 2;
  }
  return last ?? raw;
}

// Test-only locks. Both Playwright projects (phone-380 and desktop-1280) run at the same time against this one
// in-memory store, so a test that needs the whole store in a known state (for example "nothing is running")
// holds a named lock; tests that change that state hold the same lock until they put it back.
const locks = new Map(); // name -> { held: boolean, waiters: (() => void)[] }
function acquire(name, done) {
  const l = locks.get(name) ?? { held: false, waiters: [] };
  locks.set(name, l);
  if (!l.held) {
    l.held = true;
    return done();
  }
  l.waiters.push(done);
}
function release(name) {
  const l = locks.get(name);
  if (!l) return;
  const next = l.waiters.shift();
  if (next) next();
  else l.held = false;
}

function cors(res) {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "*");
  res.setHeader("access-control-allow-methods", "GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS");
  res.setHeader("access-control-expose-headers", "*");
}

function send(res, status, body, accept = "") {
  let payload = body;
  if (Array.isArray(body) && accept.includes("vnd.pgrst.object")) {
    if (body.length === 0 && status === 200) payload = null;
    else payload = body[0];
  }
  cors(res);
  res.writeHead(status, { "content-type": "application/json", "content-range": "0-0/*" });
  res.end(payload === undefined ? "" : JSON.stringify(payload));
}

function parseValue(v) {
  if (v === "null") return null;
  if (v === "true") return true;
  if (v === "false") return false;
  return v;
}
function same(a, b) {
  if (typeof a === "number") return String(a) === String(b);
  return a === b;
}
function likeRe(p) {
  const src = p
    .replace(/[.+?^${}()|[\]]/g, "\\$&")
    .replace(/\\\\([%_])/g, "\u0000$1")
    .replace(/[%*]/g, ".*")
    .replace(/_/g, ".")
    .replace(/\u0000(.)/g, "\\$1");
  return new RegExp(`^${src}$`, "is");
}
function filterFor(col, expr) {
  let neg = false;
  if (expr.startsWith("not.")) {
    neg = true;
    expr = expr.slice(4);
  }
  const dot = expr.indexOf(".");
  const op = expr.slice(0, dot);
  const val = expr.slice(dot + 1);
  let f;
  if (op === "eq") f = (r) => same(r[col], parseValue(val));
  else if (op === "neq") f = (r) => !same(r[col], parseValue(val));
  else if (op === "is") f = (r) => (r[col] ?? null) === parseValue(val);
  else if (op === "in") {
    const list = val.replace(/^\(|\)$/g, "").split(",").map((s) => s.replace(/^"|"$/g, ""));
    f = (r) => list.includes(String(r[col]));
  } else if (op === "ilike") f = (r) => likeRe(val).test(String(r[col] ?? ""));
  else if (op === "gte") f = (r) => String(r[col]) >= val;
  else if (op === "lte") f = (r) => String(r[col]) <= val;
  else if (op === "lt") f = (r) => String(r[col]) < val;
  else f = () => true;
  return neg ? (r) => !f(r) : f;
}

function query(url) {
  const filters = [];
  let order = [];
  let limit = null;
  for (const [k, v] of url.searchParams) {
    if (k === "select" || k === "on_conflict" || k === "columns") continue;
    if (k === "order") order = v.split(",").map((o) => o.split("."));
    else if (k === "limit") limit = Number(v);
    else filters.push(filterFor(k, v));
  }
  return { match: (r) => filters.every((f) => f(r)), order, limit };
}

function rpc(name, args) {
  if (name === "create_project_steps") {
    for (let n = 1; n <= 13; n++) {
      if (!tables.project_steps.some((s) => s.project_id === args.p_project && s.step_no === n)) {
        tables.project_steps.push({ project_id: args.p_project, step_no: n, state: "todo", fail_count: 0, summary: null, fail_what: null, fail_try: null, skip_reason: null, updated_at: new Date().toISOString(), updated_by: null });
      }
    }
    return null;
  }
  return 0;
}

function storage(req, res, path, body, raw) {
  // /storage/v1/object/upload/sign/studio-media/<path>   POST -> token, PUT -> upload
  const signUpload = path.match(/^\/storage\/v1\/object\/upload\/sign\/studio-media\/(.+)$/);
  if (signUpload) {
    const p = decodeURIComponent(signUpload[1]);
    if (req.method === "POST") return send(res, 200, { url: `/object/upload/sign/studio-media/${p}?token=fake-token` });
    objects.add(p);
    if (raw?.length) bytes.set(p, Buffer.from(uploadedBytes(req, raw)));
    return send(res, 200, { Key: `studio-media/${p}` });
  }
  const sign = path.match(/^\/storage\/v1\/object\/sign\/studio-media\/(.+)$/);
  if (sign) {
    // GET on a signed link serves the stored bytes when the upload carried them (e.g. a thumbnail's real size).
    const stored = bytes.get(decodeURIComponent(sign[1]));
    if (req.method === "GET" && stored) {
      cors(res);
      res.writeHead(200, { "content-type": stored[0] === 0x89 ? "image/png" : "application/octet-stream", "content-length": stored.length });
      return res.end(stored);
    }
    return send(res, 200, { signedURL: `/object/sign/studio-media/${sign[1]}?token=fake` });
  }
  if (path === "/storage/v1/object/list/studio-media") {
    const { prefix = "", search = "" } = JSON.parse(body || "{}");
    const out = [...objects]
      .filter((o) => o.startsWith(`${prefix}/`) && o.slice(prefix.length + 1).includes(search))
      .map((o) => ({ name: o.slice(prefix.length + 1), id: o, metadata: { size: 1000, mimetype: "audio/mpeg" } }));
    return send(res, 200, out);
  }
  return send(res, 200, {});
}

http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const accept = String(req.headers.accept ?? "");
    const prefer = String(req.headers.prefer ?? "");
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      const body = raw.toString();
      if (req.method === "OPTIONS") {
        cors(res);
        res.writeHead(204);
        return res.end();
      }
      // Test-only: add rows (POST /__seed {table, rows}) and read the id of a channel by slug.
      if (url.pathname === "/__seed") {
        const { table, rows } = JSON.parse(body || "{}");
        (tables[table] ??= []).push(...rows);
        return send(res, 200, { ok: true });
      }
      if (url.pathname === "/__lock") {
        const name = url.searchParams.get("name") ?? "default";
        if (url.searchParams.get("op") === "release") {
          release(name);
          return send(res, 200, { ok: true });
        }
        return acquire(name, () => send(res, 200, { ok: true }));
      }
      if (url.pathname === "/__channel") return send(res, 200, tables.channels.find((c) => c.slug === url.searchParams.get("slug")) ?? null);
      if (url.pathname === "/auth/v1/user") return send(res, 200, user);
      if (url.pathname.startsWith("/auth/v1/logout")) return send(res, 204);
      if (url.pathname.startsWith("/storage/v1/")) return storage(req, res, url.pathname, body, raw);
      if (url.pathname.startsWith("/rest/v1/rpc/")) {
        const name = url.pathname.replace("/rest/v1/rpc/", "");
        return send(res, 200, rpc(name, JSON.parse(body || "{}")));
      }
      const table = url.pathname.replace("/rest/v1/", "");
      const rows = (tables[table] ??= []);
      const q = query(url);
      const wantRows = prefer.includes("return=representation");

      if (req.method === "GET" || req.method === "HEAD") {
        let out = rows.filter(q.match);
        for (const [col, dir] of [...q.order].reverse()) {
          out = [...out].sort((a, b) => {
            const x = a[col] ?? "";
            const y = b[col] ?? "";
            return (x < y ? -1 : x > y ? 1 : 0) * (dir === "desc" ? -1 : 1);
          });
        }
        if (q.limit !== null) out = out.slice(0, q.limit);
        return send(res, 200, out, accept);
      }
      if (req.method === "POST") {
        const input = JSON.parse(body || "[]");
        const list = Array.isArray(input) ? input : [input];
        const conflict = (url.searchParams.get("on_conflict") ?? "").split(",").filter(Boolean);
        const out = [];
        for (const p of list) {
          const existing = conflict.length && prefer.includes("merge-duplicates") ? rows.find((r) => conflict.every((c) => same(r[c], p[c]))) : null;
          if (existing) {
            Object.assign(existing, p);
            out.push(existing);
          } else {
            const now = new Date().toISOString();
            const row = { id: randomUUID(), created_at: now, ...(table === "projects" ? { updated_at: now, archived_at: null, cover_path: null, status: "draft", current_step: 1, script_version: 1, caption_style_id: null, burn_captions: false, caption_options: {}, voiceover_changed_at: null } : {}), ...p };
            rows.push(row);
            out.push(row);
          }
        }
        return send(res, 201, wantRows ? out : undefined, accept);
      }
      if (req.method === "PATCH") {
        const patch = JSON.parse(body || "{}");
        const out = rows.filter(q.match);
        for (const r of out) Object.assign(r, patch);
        return send(res, 200, wantRows ? out : undefined, accept);
      }
      if (req.method === "DELETE") {
        const out = rows.filter(q.match);
        tables[table] = rows.filter((r) => !q.match(r));
        return send(res, 200, wantRows ? out : undefined, accept);
      }
      return send(res, 200, [], accept);
    });
  })
  .listen(port, "127.0.0.1");
