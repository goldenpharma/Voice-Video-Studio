"""Scene data format checks (Phase 7). Same rules as web/src/lib/scenes/schema.ts, reading the same files
(shared/scene-schema/*.json via schema_data.py). There is no rule about people, faces or animals."""

from __future__ import annotations

from typing import Any

from .schema_data import SCHEMAS, SFX

LOOKS = ("doodle", "cards", "maps", "painted")
COMMON = SCHEMAS["common"]
DEFINITIONS: dict[str, Any] = COMMON["definitions"]
SPEC_COMMON: dict[str, Any] = COMMON["spec_common"]
SHARED_KINDS: dict[str, Any] = COMMON["shared_kinds"]
SPRITES: list[str] = SCHEMAS["doodle"]["sprites"]
SFX_NAMES: list[str] = SFX["names"]
AI_KINDS = ("ai_picture", "ai_clip")
MOVING_KINDS = ("clip", "split", "recording", "ai_clip")


def kinds_for(look: str) -> list[str]:
    return list(SCHEMAS[look]["kinds"].keys()) + list(SHARED_KINDS.keys())


def kind_schema(look: str, kind: str) -> dict[str, Any] | None:
    own = SCHEMAS[look]["kinds"].get(kind) or SHARED_KINDS.get(kind)
    if not own:
        return None
    return {**own, "properties": {**SPEC_COMMON, **(own.get("properties") or {})}}


def scene_seconds(look: str) -> dict[str, float]:
    return SCHEMAS[look]["seconds"]


def _type_ok(v: Any, t: str) -> bool:
    if t == "object":
        return isinstance(v, dict)
    if t == "array":
        return isinstance(v, list)
    if t == "string":
        return isinstance(v, str)
    if t == "number":
        return isinstance(v, (int, float)) and not isinstance(v, bool) and v == v and v not in (float("inf"), float("-inf"))
    if t == "integer":
        return (isinstance(v, int) and not isinstance(v, bool)) or (isinstance(v, float) and v.is_integer())
    if t == "boolean":
        return isinstance(v, bool)
    return True


_TYPE_WORDS = {"array": "a list", "object": "an object", "string": "text"}


def validate_value(value: Any, schema: dict[str, Any], path: str = "spec") -> str | None:
    if "$ref" in schema:
        name = schema["$ref"].replace("#/definitions/", "")
        if name not in DEFINITIONS:
            return f"{path} uses an unknown definition"
        schema = DEFINITIONS[name]
    t = schema.get("type")
    if t and not _type_ok(value, t):
        return f"{path} must be {_TYPE_WORDS.get(t, 'a ' + t)}"
    if "enum" in schema and value not in schema["enum"]:
        return f"{path} must be one of {', '.join(str(x) for x in schema['enum'])}"
    if isinstance(value, str):
        if "minLength" in schema and len(value.strip()) < schema["minLength"]:
            return f"{path} is empty"
        if "maxLength" in schema and len(value) > schema["maxLength"]:
            return f"{path} is longer than {schema['maxLength']} characters"
    if _type_ok(value, "number") and not isinstance(value, str):
        if "minimum" in schema and value < schema["minimum"]:
            return f"{path} must be at least {schema['minimum']:g}"
        if "maximum" in schema and value > schema["maximum"]:
            return f"{path} must be at most {schema['maximum']:g}"
    if isinstance(value, list):
        if "minItems" in schema and len(value) < schema["minItems"]:
            n = schema["minItems"]
            return f"{path} needs at least {n} item{'' if n == 1 else 's'}"
        if "maxItems" in schema and len(value) > schema["maxItems"]:
            return f"{path} has more than {schema['maxItems']} items"
        if "items" in schema:
            for i, item in enumerate(value):
                why = validate_value(item, schema["items"], f"{path}[{i}]")
                if why:
                    return why
    if isinstance(value, dict) and ("properties" in schema or "required" in schema):
        for k in schema.get("required") or []:
            if value.get(k) is None:
                return f"{path} is missing {k}"
        props = schema.get("properties") or {}
        for k, v in value.items():
            sub = props.get(k)
            if sub is None:
                if schema.get("additionalProperties") is False:
                    return f"{path} has an unknown field {k}"
                continue
            why = validate_value(v, sub, f"{path}.{k}")
            if why:
                return why
    return None


def validate_spec(look: str, kind: str, spec: Any) -> str | None:
    """A plain reason when a scene's kind/spec does not fit the look, else None."""
    if look not in LOOKS:
        return f"unknown look {look}"
    schema = kind_schema(look, kind)
    if schema is None:
        return f"the kind {kind} is not used in the {SCHEMAS[look]['label'].lower()} look"
    why = validate_value(spec, schema, "spec")
    if why:
        return why
    if kind == "doodle":
        for i, it in enumerate(spec.get("items") or []):
            if it.get("type") == "sprite" and str(it.get("name") or "") not in SPRITES:
                return f"spec.items[{i}].name must be one of the sprites ({', '.join(SPRITES)})"
    return None
