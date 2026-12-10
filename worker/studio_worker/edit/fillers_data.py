"""Copy of shared/fillers.json (made by build_data.py; a test keeps them the same)."""

import json

FILLERS = json.loads('{"_note": "Filler words for Edit by text (Phase 13). Words are matched after lower-casing and dropping punctuation. `patterns` catch stretched spellings (umm, uhhh). `ticked` are removed by default; the others are offered unticked (A13.1). Tamil starts empty (A13.7). Read by the app (web/src/lib/shared/fillers.json) and the worker (studio_worker/edit/fillers_data.py, made by `python -m studio_worker.edit.build_data`).", "languages": {"en-US": [{"name": "um", "patterns": ["^u+m+$", "^u+h+m+$"], "ticked": true, "words": ["um"]}, {"name": "uh", "patterns": ["^u+h+$"], "ticked": true, "words": ["uh"]}, {"name": "er", "patterns": ["^e+r+m*$"], "ticked": true, "words": ["er"]}, {"name": "ah", "patterns": ["^a+h+$"], "ticked": true, "words": ["ah"]}, {"name": "hmm", "patterns": ["^h+m+$", "^m{2,}$"], "ticked": true, "words": ["hmm"]}, {"name": "you know", "patterns": [], "ticked": true, "words": ["you", "know"]}, {"name": "I mean", "patterns": [], "ticked": true, "words": ["i", "mean"]}, {"name": "like", "patterns": [], "ticked": false, "words": ["like"]}, {"name": "sort of", "patterns": [], "ticked": false, "words": ["sort", "of"]}], "ta": []}}')


def fillers_for(language: str) -> list:
    return list(FILLERS["languages"].get(language) or [])
