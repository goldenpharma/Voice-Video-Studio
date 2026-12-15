/**
 * Phase 12 — the timeline editor's rules without any wiring (pure; used by the server, the browser and tests).
 *
 * Every edit is a small patch against three things: the scene list, the hand-fixed caption words and the project's
 * sound settings. The server builds the patch from a plain command ("split scene 4 here"), works out the inverse from
 * the state before, checks the result with the Phase 7 rules and keeps both in `scene_revisions` — so undo and redo
 * are "apply the inverse / apply the patch again", and they survive a reload.
 */
import { cutPoints } from "@/lib/timings-core";
import { MIN_PART_SECONDS, mergeWithNext, sentenceRange, splitScene, textKind, wordsFor, type EditScene, type TimedSentence } from "@/lib/scenes/edit";
import { needsAfterEdit } from "@/lib/scenes/needs";
import { PAUSE_TOLERANCE } from "@/lib/scenes/validate";
import { kindsFor, SFX_NAMES, AI_KINDS, type Look } from "@/lib/scenes/schema";
import { cleanSound, type SoundSettings } from "@/lib/render-core";

// ---------------------------------------------------------------- state and patches

/** One scene as the editor changes it (no database bookkeeping). */
export type SceneData = {
  id: string;
  idx: number;
  chapter_no: number;
  t0: number;
  t1: number;
  sentence_from: number;
  sentence_to: number;
  kind: string;
  description: string;
  spec: Record<string, unknown>;
  needs: string[];
  prompt: string | null;
  asset_ids: string[];
  style_slug: string | null;
  /** The small frame from the last build (carried so an undone merge gets its frame back; never compared). */
  thumb_path?: string | null;
};

/** A caption word fixed by hand (captions and SRT only — never the script or the voice, A12.6). */
export type CaptionFix = { word: string; text: string; new_cue: boolean };

export type EditState = { scenes: SceneData[]; captions: Record<string, CaptionFix>; sound: SoundSettings };

export type EditPatch = {
  scenes?: { set: SceneData[]; drop: string[] };
  captions?: Record<string, CaptionFix | null>;
  sound?: Partial<SoundSettings>;
};

export const HISTORY_LIMIT = 200;

/** The scene fields kept in a patch (and compared for undo). */
export function sceneData(s: EditScene & { id?: string; thumb_path?: string | null }): SceneData {
  return {
    ...(s.thumb_path !== undefined ? { thumb_path: s.thumb_path } : {}),
    id: String(s.id ?? ""),
    idx: s.idx,
    chapter_no: s.chapter_no || 1,
    t0: r3(s.t0),
    t1: r3(s.t1),
    sentence_from: s.sentence_from,
    sentence_to: s.sentence_to,
    kind: s.kind,
    description: s.description ?? "",
    spec: s.spec && typeof s.spec === "object" ? s.spec : {},
    needs: Array.isArray(s.needs) ? [...s.needs] : [],
    prompt: s.prompt ?? null,
    asset_ids: Array.isArray(s.asset_ids) ? [...s.asset_ids] : [],
    style_slug: s.style_slug ?? null,
  };
}

function r3(n: number): number {
  return Math.round(Number(n) * 1000) / 1000;
}

/** JSON with sorted keys, so equal values always give the same text. */
export function stableJson(v: unknown): string {
  if (v === undefined) return "null";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
    .join(",")}}`;
}

/** A copy without some keys. */
export function omit<T extends object>(o: T, keys: string[]): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k))) as Partial<T>;
}

function sameScene(a: SceneData | undefined, b: SceneData | undefined): boolean {
  if (!a || !b) return a === b;
  return stableJson(omit(a, ["idx", "thumb_path"])) === stableJson(omit(b, ["idx", "thumb_path"]));
}

function renumber(scenes: SceneData[]): SceneData[] {
  return [...scenes].sort((a, b) => a.t0 - b.t0).map((s, k) => ({ ...s, idx: k + 1 }));
}

/** The state after a patch (scenes renumbered in time order). */
export function applyPatch(state: EditState, patch: EditPatch): EditState {
  let scenes = state.scenes;
  if (patch.scenes) {
    const drop = new Set(patch.scenes.drop);
    const set = new Map(patch.scenes.set.map((s) => [s.id, s]));
    scenes = scenes.filter((s) => !drop.has(s.id) && !set.has(s.id)).concat([...set.values()]);
    scenes = renumber(scenes);
  }
  let captions = state.captions;
  if (patch.captions) {
    captions = { ...captions };
    for (const [k, v] of Object.entries(patch.captions)) {
      if (v) captions[k] = v;
      else delete captions[k];
    }
  }
  const sound = patch.sound ? { ...state.sound, ...patch.sound } : state.sound;
  return { scenes, captions, sound };
}

/** The patch that takes the state after `patch` back to `before`. */
export function invertPatch(before: EditState, patch: EditPatch): EditPatch {
  const inv: EditPatch = {};
  if (patch.scenes) {
    const old = new Map(before.scenes.map((s) => [s.id, s]));
    const set: SceneData[] = [];
    const drop: string[] = [];
    for (const s of patch.scenes.set) {
      const was = old.get(s.id);
      if (was) set.push(was);
      else drop.push(s.id);
    }
    for (const id of patch.scenes.drop) {
      const was = old.get(id);
      if (was) set.push(was);
    }
    inv.scenes = { set, drop };
  }
  if (patch.captions) {
    inv.captions = {};
    for (const k of Object.keys(patch.captions)) inv.captions[k] = before.captions[k] ?? null;
  }
  if (patch.sound) {
    const s: Partial<SoundSettings> = {};
    for (const k of Object.keys(patch.sound) as (keyof SoundSettings)[]) (s as Record<string, unknown>)[k] = before.sound[k];
    inv.sound = s;
  }
  return inv;
}

/**
 * True when the state still shows what `patch` wrote — the safety check before undo (with the patch) and redo
 * (with the inverse): an edit that was overwritten later is not undone over the newer change.
 */
export function showsPatch(state: EditState, patch: EditPatch): boolean {
  if (patch.scenes) {
    const now = new Map(state.scenes.map((s) => [s.id, s]));
    if (!patch.scenes.set.every((s) => sameScene(now.get(s.id), s))) return false;
    if (patch.scenes.drop.some((id) => now.has(id))) return false;
  }
  if (patch.captions) {
    for (const [k, v] of Object.entries(patch.captions)) if (stableJson(state.captions[k] ?? null) !== stableJson(v)) return false;
  }
  if (patch.sound) {
    for (const [k, v] of Object.entries(patch.sound)) if (state.sound[k as keyof SoundSettings] !== v) return false;
  }
  return true;
}

/** True when a patch changes which scenes exist or where any of them start or end. */
export function isStructural(before: EditState, patch: EditPatch): boolean {
  if (!patch.scenes) return false;
  if (patch.scenes.drop.length) return true;
  const old = new Map(before.scenes.map((s) => [s.id, s]));
  return patch.scenes.set.some((s) => {
    const was = old.get(s.id);
    return !was || was.t0 !== s.t0 || was.t1 !== s.t1;
  });
}

/** Only the scenes that differ, plus the ones dropped (a patch never carries unchanged scenes). */
export function scenesPatch(before: SceneData[], after: SceneData[]): { set: SceneData[]; drop: string[] } {
  const old = new Map(before.map((s) => [s.id, s]));
  const next = new Set(after.map((s) => s.id));
  return {
    set: after.filter((s) => !sameScene(old.get(s.id), s)),
    drop: before.filter((s) => !next.has(s.id)).map((s) => s.id),
  };
}

export function isEmptyPatch(p: EditPatch): boolean {
  return !(p.scenes && (p.scenes.set.length || p.scenes.drop.length)) && !(p.captions && Object.keys(p.captions).length) && !(p.sound && Object.keys(p.sound).length);
}

// ---------------------------------------------------------------- commands

export type EditOp =
  | { op: "scene"; sceneId: string; kind: string; description: string; spec: Record<string, unknown> }
  | { op: "visual"; sceneId: string; choice: VisualChoice }
  | { op: "split"; sceneId: string; at: number }
  | { op: "merge"; sceneId: string }
  | { op: "move_cut"; sceneId: string; to: number }
  | { op: "reset"; sceneId: string }
  | { op: "caption"; wordIndex: number; text: string | null; newCue: boolean }
  | { op: "sfx_add"; sceneId: string; name: string; at: number }
  | { op: "sfx_remove"; sceneId: string; index: number }
  | { op: "sound"; sound: Partial<SoundSettings> };

export type VisualChoice = "photo" | "drawn" | "text" | "ai_picture" | "ai_clip";
export const VISUAL_CHOICES: { id: VisualChoice; label: string }[] = [
  { id: "photo", label: "Photo" },
  { id: "drawn", label: "Drawn" },
  { id: "text", label: "Text card" },
  { id: "ai_picture", label: "AI picture" },
  { id: "ai_clip", label: "AI clip" },
];

/** What the server needs to turn a command into a patch. */
export type OpContext = {
  look: Look;
  pauses: [number, number][];
  sentences: TimedSentence[];
  /** Caption words in time order (index = the word's number). */
  words: { w: string; s: number; e: number }[];
  /** The approved plan's scenes (for "Reset this scene"). */
  approved: { id: string; kind: string; spec: Record<string, unknown>; description: string; prompt: string | null }[];
  /** A fresh id for the second half of a split (so redo makes the same scene again). */
  newId: () => string;
};

export type Built = { ok: true; patch: EditPatch; label: string } | { ok: false; error: string };

const MAX_SFX_PER_SCENE = 4;

/** The pause band a time falls in (with the usual 0.05 s tolerance), or null. */
export function pauseAt(t: number, pauses: [number, number][]): [number, number] | null {
  return pauses.find(([a, b]) => t >= a - PAUSE_TOLERANCE && t <= b + PAUSE_TOLERANCE) ?? null;
}

/** Where a cut dropped at `t` lands: the cut point of the pause under it, or null when `t` is not in a pause. */
export function snapCut(t: number, pauses: [number, number][]): number | null {
  const band = pauseAt(t, pauses);
  return band ? cutPoints([band])[0]! : null;
}

/** The spec a quick "Change visual" choice starts from, or null when this look has no such kind. */
export function visualStart(look: Look, choice: VisualChoice, scene: SceneData, words: string): { kind: string; spec: Record<string, unknown>; prompt: string | null } | null {
  const kinds = kindsFor(look);
  const about = (scene.description || words).trim().slice(0, 300) || "the scene";
  const pick = (k: string) => (kinds.includes(k) ? k : null);
  if (choice === "photo") {
    const k = pick("photo_full");
    return k ? { kind: k, spec: { photo_query: about.slice(0, 120), move: "push_in" }, prompt: null } : null;
  }
  if (choice === "text") {
    const tk = textKind(look);
    return kinds.includes(tk.kind) ? { kind: tk.kind, spec: tk.spec(words || about), prompt: null } : null;
  }
  if (choice === "drawn") {
    const k = pick("doodle");
    return k ? { kind: k, spec: { layout: "single", items: [{ type: "text", text: (words || about).split(/\s+/).slice(0, 6).join(" ").slice(0, 60) }] }, prompt: null } : null;
  }
  const k = pick(choice);
  return k ? { kind: k, spec: { prompt: about }, prompt: about } : null;
}

function withSfx(scene: SceneData, list: { name: string; at: number }[]): SceneData {
  const spec = { ...scene.spec };
  if (list.length) spec.sfx = list;
  else delete spec.sfx;
  return { ...scene, spec };
}

export function sfxOf(scene: Pick<SceneData, "spec">): { name: string; at: number }[] {
  const v = scene.spec?.sfx;
  return Array.isArray(v) ? (v as { name?: unknown; at?: unknown }[]).filter((x) => x && typeof x.name === "string").map((x) => ({ name: String(x.name), at: Number(x.at) || 0 })) : [];
}

/**
 * Turns a command into a patch against `state`. Rule checks that need the server (content, plan issues, spec schema)
 * run afterwards on the resulting state; the timing rules (cuts only on pauses, rule 17) are enforced here.
 */
export function buildPatch(state: EditState, op: EditOp, ctx: OpContext): Built {
  const no = (error: string): Built => ({ ok: false, error });
  const scenes = state.scenes;
  const find = (id: string) => scenes.find((s) => s.id === id);
  const set = (next: SceneData[], label: string): Built => {
    const p = scenesPatch(scenes, next);
    return p.set.length || p.drop.length ? { ok: true, patch: { scenes: p }, label } : no("Nothing changed.");
  };

  switch (op.op) {
    case "scene": {
      const s = find(op.sceneId);
      if (!s) return no("That scene is not here.");
      if (!kindsFor(ctx.look).includes(op.kind)) return no("Pick a kind this look can show.");
      const spec = op.spec && typeof op.spec === "object" && !Array.isArray(op.spec) ? op.spec : {};
      if (JSON.stringify(spec).length > 20_000) return no("This scene has too much text.");
      const prompt = (AI_KINDS as readonly string[]).includes(op.kind) && typeof spec.prompt === "string" ? spec.prompt.slice(0, 2000) : null;
      const next: SceneData = { ...s, kind: op.kind, spec, description: String(op.description ?? "").trim().slice(0, 500), prompt, needs: needsAfterEdit(op.kind, spec, s.asset_ids.length) };
      return set(scenes.map((x) => (x.id === s.id ? next : x)), `Changed scene ${s.idx}`);
    }
    case "visual": {
      const s = find(op.sceneId);
      if (!s) return no("That scene is not here.");
      const v = visualStart(ctx.look, op.choice, s, wordsFor(ctx.sentences, s.sentence_from, s.sentence_to));
      if (!v) return no("This look has no scene of that kind.");
      // A real photo search keeps what the scene already holds when it is already a photo scene.
      if (v.kind === s.kind) return no("The scene already shows that.");
      const next: SceneData = { ...s, kind: v.kind, spec: { ...v.spec, ...(s.spec.sfx ? { sfx: s.spec.sfx } : {}) }, prompt: v.prompt, needs: needsAfterEdit(v.kind, v.spec, s.asset_ids.length) };
      const label = VISUAL_CHOICES.find((c) => c.id === op.choice)!.label;
      return set(scenes.map((x) => (x.id === s.id ? next : x)), `Scene ${s.idx} changed to ${label.toLowerCase()}`);
    }
    case "split": {
      const s = find(op.sceneId);
      if (!s) return no("That scene is not here.");
      const band = pauseAt(op.at, ctx.pauses);
      if (!band) return no("Move to a pause to split. Cuts only go where the voice pauses.");
      const cut = cutPoints([band])[0]!;
      if (!(cut > s.t0 + MIN_PART_SECONDS && cut < s.t1 - MIN_PART_SECONDS)) return no("That pause is too close to the scene's edge to split here.");
      const r = splitScene(scenes as EditScene[], s.idx, [band], ctx.sentences, op.at);
      if (!r.ok) return no(r.error);
      const id = ctx.newId();
      const next = r.scenes.map((x) => sceneData(x.id ? x : { ...x, id }));
      return set(next, `Split scene ${s.idx} at ${cut.toFixed(2)} s`);
    }
    case "merge": {
      const s = find(op.sceneId);
      if (!s) return no("That scene is not here.");
      const r = mergeWithNext(scenes as EditScene[], s.idx);
      if (!r.ok) return no(r.error);
      return set(r.scenes.map((x) => sceneData(x)), `Merged scenes ${s.idx} and ${s.idx + 1}`);
    }
    case "move_cut": {
      const sorted = renumber(scenes);
      const k = sorted.findIndex((x) => x.id === op.sceneId);
      const s = sorted[k];
      const nx = sorted[k + 1];
      if (!s) return no("That scene is not here.");
      if (!nx) return no("The end of the last scene is the end of the voice. It cannot move.");
      const cut = snapCut(op.to, ctx.pauses);
      if (cut === null) return no("A cut can only go on a pause in the voice. Drop it on a shaded pause.");
      if (!(cut > s.t0 + MIN_PART_SECONDS && cut < nx.t1 - MIN_PART_SECONDS)) return no("That would leave a scene too short. Pick a pause further in.");
      if (Math.abs(cut - s.t1) < 0.001) return no("Nothing changed.");
      const a = sentenceRange(ctx.sentences, s.t0, cut);
      const b = sentenceRange(ctx.sentences, cut, nx.t1);
      const left: SceneData = { ...s, t1: r3(cut), sentence_from: a.from, sentence_to: a.to };
      const right: SceneData = { ...nx, t0: r3(cut), sentence_from: b.from, sentence_to: b.to };
      return set(sorted.map((x) => (x.id === s.id ? left : x.id === nx.id ? right : x)), `Moved the cut after scene ${s.idx} to ${cut.toFixed(2)} s`);
    }
    case "reset": {
      const s = find(op.sceneId);
      if (!s) return no("That scene is not here.");
      const a = ctx.approved.find((x) => x.id === s.id);
      if (!a) return no("This scene was made after the plan was approved, so there is no approved version to go back to.");
      const next: SceneData = { ...s, kind: a.kind, spec: a.spec ?? {}, description: a.description ?? "", prompt: a.prompt ?? null, needs: needsAfterEdit(a.kind, a.spec ?? {}, s.asset_ids.length) };
      return set(scenes.map((x) => (x.id === s.id ? next : x)), `Reset scene ${s.idx} to the approved plan`);
    }
    case "caption": {
      const w = ctx.words[op.wordIndex];
      if (!Number.isInteger(op.wordIndex) || !w) return no("That caption word is not here.");
      const text = op.text === null ? null : op.text.trim().replace(/\s+/g, " ").slice(0, 80);
      if (text !== null && !text) return no("Type the word as it should read, or press Undo fix.");
      const key = String(op.wordIndex);
      const fix: CaptionFix | null = text === null && !op.newCue ? null : { word: w.w.slice(0, 80), text: text ?? state.captions[key]?.text ?? w.w.slice(0, 80), new_cue: op.newCue };
      if (stableJson(state.captions[key] ?? null) === stableJson(fix)) return no("Nothing changed.");
      const label = op.newCue && !state.captions[key]?.new_cue ? `New caption starts at “${w.w}”` : fix ? `Caption word “${w.w}” → “${fix.text}”` : `Caption word “${w.w}” back as spoken`;
      return { ok: true, patch: { captions: { [key]: fix } }, label };
    }
    case "sfx_add": {
      const s = find(op.sceneId);
      if (!s) return no("That scene is not here.");
      if (!SFX_NAMES.includes(op.name)) return no("Pick a sound effect from the list.");
      const list = sfxOf(s);
      if (list.length >= MAX_SFX_PER_SCENE) return no(`A scene can have up to ${MAX_SFX_PER_SCENE} sound effects.`);
      const dur = s.t1 - s.t0;
      const at = Math.round(Math.min(Math.max(0, Number(op.at) || 0), Math.max(0, dur - 0.1)) * 100) / 100;
      return set(scenes.map((x) => (x.id === s.id ? withSfx(s, [...list, { name: op.name, at }].sort((p, q) => p.at - q.at)) : x)), `Added a sound effect to scene ${s.idx}`);
    }
    case "sfx_remove": {
      const s = find(op.sceneId);
      if (!s) return no("That scene is not here.");
      const list = sfxOf(s);
      if (!list[op.index]) return no("That sound effect is not on this scene.");
      return set(scenes.map((x) => (x.id === s.id ? withSfx(s, list.filter((_, k) => k !== op.index)) : x)), `Removed a sound effect from scene ${s.idx}`);
    }
    case "sound": {
      const merged = cleanSound({ ...state.sound, ...op.sound });
      if (!merged) return no("Those sound settings are not allowed.");
      const diff: Partial<SoundSettings> = {};
      for (const k of Object.keys(merged) as (keyof SoundSettings)[]) if (merged[k] !== state.sound[k]) (diff as Record<string, unknown>)[k] = merged[k];
      if (!Object.keys(diff).length) return no("Nothing changed.");
      const label = diff.musicEnabled !== undefined ? `Music ${diff.musicEnabled ? "on" : "off"}` : diff.sfxEnabled !== undefined ? `Sound effects ${diff.sfxEnabled ? "on" : "off"}` : "Changed the sound settings";
      return { ok: true, patch: { sound: diff }, label };
    }
  }
}

// ---------------------------------------------------------------- what changed since the last build

/** A short, stable hash (53-bit FNV-style); the same in the browser and on the server. */
export function shortHash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** The key the build keeps the sound under in `renders.scene_hashes`. */
export const SOUND_KEY = "_sound";

/**
 * What a scene's picture is made from: kind, spec without its sound effects, timing and the files in its slots.
 * A scene is "changed" when this differs from the hash the last build recorded.
 */
export function pictureHash(s: { kind: string; spec: Record<string, unknown>; t0: number; t1: number; slots?: Record<string, { asset_id?: string; made?: string; crop?: unknown }> | null }, look: string, characterStyle: string): string {
  const spec = omit(s.spec ?? {}, ["sfx"]);
  const slots = Object.fromEntries(Object.entries(s.slots ?? {}).map(([k, v]) => [k, [v?.asset_id ?? "", v?.made ?? "", v?.crop ?? null]]));
  return shortHash(stableJson([look, characterStyle, s.kind, spec, r3(s.t0), r3(s.t1), slots]));
}

/** What the sound mix is made from: the settings, the music track and every scene's sound effects in time. */
export function soundHash(sound: Record<string, unknown>, scenes: { t0: number; spec: Record<string, unknown> }[]): string {
  const fx = [...scenes].sort((a, b) => a.t0 - b.t0).map((s) => [r3(s.t0), sfxOf(s)]);
  return shortHash(stableJson([sound, fx]));
}

/** What the sound mix depends on (settings that change the mix, and which music track). */
export function soundInputs(sound: SoundSettings, trackId: string | null): Record<string, unknown> {
  return {
    sfx_enabled: sound.sfxEnabled,
    sfx_level_db: sound.sfxLevelDb,
    music: sound.musicEnabled ? { track: trackId, under_db: sound.musicUnderDb, fade_in: sound.fadeIn, fade_out: sound.fadeOut, loop: sound.loop } : null,
  };
}

export type SlotKeys = Record<string, { asset_id?: string; made?: string; crop?: unknown }>;

/**
 * What changed against the build the editor compares with, worked out in the browser after every edit:
 * scene pictures (hash per scene) and the sound (settings + every sound effect).
 */
export function compareWithBuild(
  base: { hashes: Record<string, string>; tEnd: number | null } | null,
  scenes: Pick<SceneData, "id" | "kind" | "spec" | "t0" | "t1">[],
  slots: Record<string, SlotKeys>,
  look: string,
  characterStyle: string,
  sound: SoundSettings,
  trackId: string | null,
): { changed: string[]; soundChanged: boolean; inRange: number } {
  if (!base) return { changed: [], soundChanged: false, inRange: scenes.length };
  const cur = scenes.map((s) => ({ id: s.id, t0: s.t0, hash: pictureHash({ ...s, slots: slots[s.id] ?? null }, look, characterStyle) }));
  const changed = changedScenes(base.hashes, cur, base.tEnd);
  const has = Object.keys(base.hashes).length > 0;
  const soundChanged = has && base.hashes[SOUND_KEY] !== soundHash(soundInputs(sound, trackId), scenes);
  const inRange = base.tEnd ? cur.filter((c) => c.t0 < base.tEnd! - 0.01).length : cur.length;
  return { changed, soundChanged, inRange };
}

/** Scene ids whose picture differs from the build (a sample only covers its first minutes). */
export function changedScenes(hashes: Record<string, string>, current: { id: string; t0: number; hash: string }[], tEnd: number | null): string[] {
  return current.filter((s) => (tEnd === null || s.t0 < tEnd - 0.01) && hashes[s.id] !== s.hash).map((s) => s.id);
}

/**
 * How "Rebuild changes" runs: nothing to do, only the sound mixed again, or the changed scenes drawn (the rest come
 * from the cache). More than 10% of scenes changed re-opens the owner's stop at the sample (Phase 7/9 rule).
 */
export function rebuildMode(changed: number, total: number, soundChanged: boolean): { mode: "none" | "remix" | "redraw"; big: boolean } {
  if (changed > 0) return { mode: "redraw", big: total > 0 && changed / total > 0.1 };
  return { mode: soundChanged ? "remix" : "none", big: false };
}

/** The status line under the editor's title (plain words). */
export function editorStatus(o: { building: { message: string | null } | null; hasVideo: boolean; expired: boolean; changed: number; soundChanged: boolean }): string {
  if (o.building) return o.building.message || "Building…";
  if (!o.hasVideo) return o.expired ? "The video was deleted by the 10-day cleanup. Rebuild to watch again." : "No video yet. This shows the plan as pictures. Build the 2-minute sample to watch it.";
  if (o.changed) return `${o.changed} scene${o.changed === 1 ? "" : "s"} changed — rebuild to see ${o.changed === 1 ? "it" : "them"}`;
  if (o.soundChanged) return "The sound changed — rebuild to hear it";
  return "Your video is ready to download";
}

/** Caption words with the hand fixes applied (stale fixes — the word at that place is different now — are ignored). */
export function fixedWords(words: { w: string; s: number; e: number }[], captions: Record<string, CaptionFix>): { w: string; s: number; e: number; fixed: boolean; newCue: boolean }[] {
  return words.map((x, k) => {
    const f = captions[String(k)];
    const ok = f && f.word === x.w;
    return { ...x, w: ok ? f.text : x.w, fixed: Boolean(ok && f.text !== x.w), newCue: Boolean(ok && f.new_cue) };
  });
}

// ---------------------------------------------------------------- captions with hand fixes

function srtTime(t: number): string {
  const ms = Math.max(0, Math.round(t * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
}

/**
 * The subtitle file made again from the timed words once any caption word was fixed by hand (A12.6: captions and
 * SRT only, never the voice). A new caption starts at a hand-marked word, after a sentence end, at a pause over
 * 0.6 s, or after 7 words / 3.5 seconds.
 */
export function srtFromWords(words: { w: string; s: number; e: number; newCue?: boolean }[]): string {
  const cues: { s: number; e: number; text: string[] }[] = [];
  let cur: { s: number; e: number; text: string[] } | null = null;
  let prevEnd = -1;
  let prevWord = "";
  for (const w of words) {
    const text = w.w.trim();
    if (!text) continue;
    const brk = !cur || w.newCue || /[.?!]["”’)]?$/.test(prevWord) || w.s - prevEnd > 0.6 || cur.text.length >= 7 || w.e - cur.s > 3.5;
    if (brk) {
      cur = { s: w.s, e: w.e, text: [text] };
      cues.push(cur);
    } else {
      cur!.text.push(text);
      cur!.e = w.e;
    }
    prevEnd = w.e;
    prevWord = text;
  }
  return cues.map((c, k) => `${k + 1}\n${srtTime(c.s)} --> ${srtTime(Math.max(c.e, c.s + 0.3))}\n${c.text.join(" ")}\n`).join("\n");
}
