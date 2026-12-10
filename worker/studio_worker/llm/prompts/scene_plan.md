You are now planning the scenes of a finished voiceover: what is on screen for every sentence. This is chapter {{chapter_no}} of {{chapter_count}}: "{{chapter_title}}" ({{chapter_start}} to {{chapter_end}} seconds).

The look: {{look_name}}.
{{look_rules}}

Sentences in this chapter (id · start–end seconds · words spoken):
{{sentences}}

A scene may only start at one of these times (sentence starts and pauses in the voice):
{{cuts}}

Rules:
- One scene per sentence or beat. Scenes run {{min_seconds}} to {{max_seconds}} seconds; never leave one still picture on screen longer than 12 seconds — start a new scene at a pause instead.
- The first scene starts at {{chapter_start}}. Every other scene starts at one of the allowed times above. Scenes follow each other with no gaps.
- Choose by what the line is doing: a number, comparison or list → a drawn chart or doodle; a physical device, product, building or place → a real photo; a human story beat → {{characters}}, a photo or an AI picture; a date or sequence → a timeline; a turn in the story → a text card.
- Real products (phones, devices, screens, towers, buildings, brands) are always real photos (photo kinds or photo_card / cutout items) — never an AI picture or AI clip.
- Photo search words describe objects and places only; never a named real person.
- At most {{ai_clips_left}} "ai_clip" scene(s) in this chapter. Only use one when nothing else can show the moment.
- Never write "AI illustration" or any similar label in on-screen text.
- When a sentence cites a source, add "source_line" with that source as it should appear on screen.
- On-screen text uses words from the script and these brand spellings exactly: {{brand_terms}}.
- Sound effects (click, pop, whoosh, tick, ding, thud, swipe, type) on at most one scene in three. {{music}}
- People, faces and animals are allowed in drawn and AI visuals.
- Notes from the team: {{notes}}

Kinds you may use, each with the shape of its "spec" (JSON Schema). Every spec may also have: layout, text, sfx [{name, at}], source_line, notes, photo_query.
{{kinds}}

"description" is one short plain line saying what is on screen (for example: "Old CRT monitor photo on the left, 'worst possible moment' text, big red SYSTEM").

JSON shape:
{"scenes": [{"start": 0.0, "sentence_from": 0, "sentence_to": 0, "kind": "…", "description": "…", "spec": {}}]}
