/**
 * Scene data format (Phase 7): one JSON Schema file per look plus common.json, shared with the worker
 * (shared/scene-schema/*, copied to web/src/lib/shared/scene-schema; worker/studio_worker/scenes/schema.py
 * checks the same files). A scene = timing + `kind` + `spec`. Pure (safe for the browser).
 *
 * The validator understands the small JSON Schema subset the files use: type, properties, required,
 * additionalProperties, enum, items, minItems, maxItems, minLength, maxLength, minimum, maximum and $ref to
 * `#/definitions/...` in common.json. There is no rule about people, faces or animals.
 */
import common from "@/lib/shared/scene-schema/common.json";
import doodle from "@/lib/shared/scene-schema/doodle.json";
import cards from "@/lib/shared/scene-schema/cards.json";
import maps from "@/lib/shared/scene-schema/maps.json";
import painted from "@/lib/shared/scene-schema/painted.json";
import sfx from "@/lib/shared/sfx.json";

export type Look = "doodle" | "cards" | "maps" | "painted";
export type JsonSchema = {
  type?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  enum?: unknown[];
  items?: JsonSchema;
  minItems?: number;
  maxItems?: number;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  $ref?: string;
};

type LookFile = { look: string; label: string; seconds: { min: number; max: number }; kinds: Record<string, JsonSchema>; sprites?: string[]; layouts?: string[] };

export const LOOK_FILES: Record<Look, LookFile> = {
  doodle: doodle as LookFile,
  cards: cards as LookFile,
  maps: maps as LookFile,
  painted: painted as LookFile,
};

const DEFINITIONS = common.definitions as Record<string, JsonSchema>;
const SPEC_COMMON = common.spec_common as Record<string, JsonSchema>;
export const SHARED_KINDS = common.shared_kinds as Record<string, JsonSchema>;
export const SPRITES: string[] = doodle.sprites;
export const SFX_NAMES: string[] = sfx.names;
export const SFX_LABELS: Record<string, string> = sfx.labels;

export const AI_KINDS = ["ai_picture", "ai_clip"] as const;
/** Kinds that show moving video, not a still (the 12-second still rule does not apply). */
export const MOVING_KINDS = ["clip", "split", "recording", "ai_clip"] as const;
/** Kinds that need a real photo found (rule 2: real photos for physical objects). */
export const PHOTO_KINDS = ["photo_full", "money_photo", "photo_pair"] as const;
export const RECORDING_KINDS = ["clip", "split", "recording", "score"] as const;

/** Plain chip labels for the scene list. */
export const KIND_LABELS: Record<string, string> = {
  doodle: "Doodle",
  photo_full: "Photo",
  text_card: "Text card",
  timeline: "Timeline",
  money_photo: "Money photo",
  clip: "Clip",
  split: "Split",
  chat: "Chat",
  list: "List",
  timers: "Timers",
  bars: "Chart",
  meter: "Meter",
  counter: "Counter",
  score: "Score",
  title: "Title",
  prompt: "Prompt",
  hook: "Hook",
  map_region: "Map",
  map_route: "Route map",
  photo_pair: "Photo pair",
  date_card: "Date card",
  quote_card: "Quote card",
  title_card: "Title card",
  ai_picture: "AI picture",
  ai_clip: "AI clip",
  recording: "Recording",
};

export function isLook(v: unknown): v is Look {
  return v === "doodle" || v === "cards" || v === "maps" || v === "painted";
}

/** The kinds a scene may use in this look: the look's own kinds plus the shared ones. */
export function kindsFor(look: Look): string[] {
  return [...Object.keys(LOOK_FILES[look].kinds), ...Object.keys(SHARED_KINDS)];
}

export function kindSchema(look: Look, kind: string): JsonSchema | null {
  const own = LOOK_FILES[look].kinds[kind] ?? SHARED_KINDS[kind];
  if (!own) return null;
  return { ...own, properties: { ...SPEC_COMMON, ...(own.properties ?? {}) } };
}

/** Scene length limits for the look (plan A7.2: 1.5–6 s doodle, 3–12 s others). */
export function sceneSeconds(look: Look): { min: number; max: number } {
  return LOOK_FILES[look].seconds;
}

function typeOk(v: unknown, t: string): boolean {
  switch (t) {
    case "object":
      return typeof v === "object" && v !== null && !Array.isArray(v);
    case "array":
      return Array.isArray(v);
    case "string":
      return typeof v === "string";
    case "number":
      return typeof v === "number" && Number.isFinite(v);
    case "integer":
      return typeof v === "number" && Number.isInteger(v);
    case "boolean":
      return typeof v === "boolean";
    default:
      return true;
  }
}

/** Checks a value against a schema. Returns a plain reason, or null when it fits. */
export function validateValue(value: unknown, schemaIn: JsonSchema, path = "spec"): string | null {
  let schema = schemaIn;
  if (schema.$ref) {
    const name = schema.$ref.replace("#/definitions/", "");
    const def = DEFINITIONS[name];
    if (!def) return `${path} uses an unknown definition`;
    schema = def;
  }
  if (schema.type && !typeOk(value, schema.type)) return `${path} must be ${schema.type === "array" ? "a list" : schema.type === "object" ? "an object" : schema.type === "string" ? "text" : schema.type === "integer" ? "a whole number" : `a ${schema.type}`}`;
  if (schema.enum && !schema.enum.includes(value)) return `${path} must be one of ${schema.enum.join(", ")}`;
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.trim().length < schema.minLength) return `${path} is empty`;
    if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${path} is longer than ${schema.maxLength} characters`;
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) return `${path} must be at least ${schema.minimum}`;
    if (schema.maximum !== undefined && value > schema.maximum) return `${path} must be at most ${schema.maximum}`;
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) return `${path} needs at least ${schema.minItems} item${schema.minItems === 1 ? "" : "s"}`;
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return `${path} has more than ${schema.maxItems} items`;
    if (schema.items) {
      for (let i = 0; i < value.length; i++) {
        const why = validateValue(value[i], schema.items, `${path}[${i}]`);
        if (why) return why;
      }
    }
  }
  if (typeOk(value, "object") && (schema.properties || schema.required)) {
    const obj = value as Record<string, unknown>;
    for (const k of schema.required ?? []) if (!(k in obj) || obj[k] === null || obj[k] === undefined) return `${path} is missing ${k}`;
    const props = schema.properties ?? {};
    for (const [k, v] of Object.entries(obj)) {
      const sub = props[k];
      if (!sub) {
        if (schema.additionalProperties === false) return `${path} has an unknown field ${k}`;
        continue;
      }
      const why = validateValue(v, sub, `${path}.${k}`);
      if (why) return why;
    }
  }
  return null;
}

/** Checks one scene's kind and spec for a look. Returns a plain reason, or null when it fits. */
export function validateSpec(look: Look, kind: string, spec: unknown): string | null {
  const schema = kindSchema(look, kind);
  if (!schema) return `the kind ${kind} is not used in the ${LOOK_FILES[look].label.toLowerCase()} look`;
  const why = validateValue(spec, schema, "spec");
  if (why) return why;
  if (kind === "doodle") {
    const items = ((spec as { items?: { type: string; name?: string }[] }).items ?? []);
    for (let i = 0; i < items.length; i++) {
      const it = items[i]!;
      if (it.type === "sprite" && !SPRITES.includes(String(it.name ?? ""))) return `spec.items[${i}].name must be one of the sprites (${SPRITES.join(", ")})`;
    }
  }
  return null;
}
