"""Small JSON schemas for Claude's answers and a validator (only what the answers need: object, array, string,
integer, enum, required keys, max lengths). Returns a plain reason, or None when the answer fits."""

from __future__ import annotations

from typing import Any


def validate(value: Any, schema: dict[str, Any], path: str = "answer") -> str | None:
    t = schema.get("type")
    if t == "object":
        if not isinstance(value, dict):
            return f"{path} must be an object"
        for key in schema.get("required", []):
            if key not in value:
                return f"{path} is missing {key}"
        for key, sub in (schema.get("properties") or {}).items():
            if key in value:
                why = validate(value[key], sub, f"{path}.{key}")
                if why:
                    return why
        return None
    if t == "array":
        if not isinstance(value, list):
            return f"{path} must be a list"
        if len(value) < schema.get("minItems", 0):
            return f"{path} needs at least {schema['minItems']} items"
        if "maxItems" in schema and len(value) > schema["maxItems"]:
            return f"{path} has more than {schema['maxItems']} items"
        for i, item in enumerate(value):
            why = validate(item, schema.get("items") or {}, f"{path}[{i}]")
            if why:
                return why
        return None
    if t == "string":
        if not isinstance(value, str):
            return f"{path} must be text"
        if len(value.strip()) < schema.get("minLength", 0):
            return f"{path} is empty"
        if "maxLength" in schema and len(value) > schema["maxLength"]:
            return f"{path} is longer than {schema['maxLength']} characters"
        if "enum" in schema and value not in schema["enum"]:
            return f"{path} must be one of {', '.join(schema['enum'])}"
        return None
    if t == "integer":
        if isinstance(value, bool) or not isinstance(value, int):
            return f"{path} must be a whole number"
        return None
    if t == "number":
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            return f"{path} must be a number"
        return None
    if t == "any_object":
        if not isinstance(value, dict):
            return f"{path} must be an object"
        return None
    return None


def obj(required: list[str], **props: dict[str, Any]) -> dict[str, Any]:
    return {"type": "object", "required": required, "properties": props}


def arr(items: dict[str, Any], min_items: int = 0, max_items: int | None = None) -> dict[str, Any]:
    out: dict[str, Any] = {"type": "array", "items": items, "minItems": min_items}
    if max_items is not None:
        out["maxItems"] = max_items
    return out


def text(min_length: int = 1, max_length: int | None = None, enum: list[str] | None = None) -> dict[str, Any]:
    out: dict[str, Any] = {"type": "string", "minLength": min_length}
    if max_length is not None:
        out["maxLength"] = max_length
    if enum:
        out["enum"] = enum
    return out


ANGLES = obj(
    ["angles"],
    angles=arr(obj(["angle", "why_not_covered", "nearest_video_ids"], angle=text(3, 300), why_not_covered=text(3, 600), nearest_video_ids=arr(text(1, 20), 0, 5)), 1, 5),
)

FACT = obj(["claim", "line"], claim=text(3, 1000), line=text(0, 2000))


def titles_schema(max_chars: int) -> dict[str, Any]:
    t = obj(["slot", "title"], slot=text(1, 1, ["A", "B", "C"]), title=text(3, max_chars))
    return obj(["titles", "preferred", "why"], titles=arr(t, 3, 3), preferred=text(1, 1, ["A", "B", "C"]), why=text(3, 400))


SCRIPT_PART = obj(["script", "facts_to_check"], script=text(50), facts_to_check=arr(FACT, 0, 60))

REWRITE = obj(["line"], line=text(3, 2000))

FACT_LIST = obj(["facts"], facts=arr(FACT, 0, 60))

FACT_RESULT = obj(
    ["id", "status", "finding", "sources", "suggested_line"],
    id=text(1, 64),
    status=text(1, 10, ["right", "wrong", "unclear"]),
    finding=text(0, 800),
    sources=arr(text(8, 500), 0, 3),
    suggested_line=text(0, 2000),
)
FACT_CHECK = obj(["results"], results=arr(FACT_RESULT, 1, 4))


# Phase 7 — scene plans. Each scene's spec is checked against the look's scene schema by the job itself.
SCENE = obj(
    ["start", "sentence_from", "sentence_to", "kind", "description", "spec"],
    start={"type": "number"},
    sentence_from={"type": "integer"},
    sentence_to={"type": "integer"},
    kind=text(2, 30),
    description=text(0, 500),
    spec={"type": "any_object"},
)
SCENE_PLAN = obj(["scenes"], scenes=arr(SCENE, 1, 80))
SCENE_REDO = obj(["kind", "description", "spec"], kind=text(2, 30), description=text(0, 500), spec={"type": "any_object"})


SHORTS_PICK = obj(["picks"], picks=arr(obj(["id", "reason", "title"], id=text(1, 10), reason=text(3, 200), title=text(3, 59)), 1, 10))

# Phase 15 — upload pack: the description's hook, the tags and the pinned comment in one call.
DESCRIPTION_BITS = obj(
    ["hook", "tags", "pinned_comment"],
    hook=text(3, 200),
    tags=arr(text(1, 100), 8, 12),
    pinned_comment=text(3, 500),
)
