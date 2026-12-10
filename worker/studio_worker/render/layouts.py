"""Layout presets for doodle scenes: the planner names a preset and slots, never pixel positions (Phase 7).

Each slot is (centre x, centre y, box width, box height) on the 1920×1080 frame. The top 130 px hold the header
(channel name and chapter label), so slots stay below it. Items are scaled to fit their box.
"""

from __future__ import annotations

Slot = tuple[float, float, float, float]

LAYOUTS: dict[str, list[Slot]] = {
    "single": [(960, 560, 1000, 680), (960, 965, 1600, 150), (330, 330, 420, 300), (1590, 330, 420, 300), (330, 760, 420, 380), (1590, 760, 420, 380)],
    "left_right": [(560, 560, 760, 700), (1360, 560, 760, 700), (960, 985, 1700, 130), (960, 240, 900, 160), (960, 560, 260, 220), (960, 800, 500, 200)],
    "two_up": [(530, 530, 740, 620), (1390, 530, 740, 620), (530, 920, 760, 140), (1390, 920, 760, 140), (960, 530, 230, 200), (960, 1010, 1500, 100)],
    "three_row": [(370, 540, 540, 560), (960, 540, 540, 560), (1550, 540, 540, 560), (370, 900, 560, 150), (960, 900, 560, 150), (1550, 900, 560, 150)],
    "big_number": [(960, 500, 1600, 460), (960, 850, 1600, 200), (300, 560, 420, 460), (1620, 560, 420, 460), (960, 210, 1200, 140), (960, 1000, 1500, 110)],
}
HEADER_BOTTOM = 130
DEFAULT_LAYOUT = "single"


def slots_for(layout: str) -> list[Slot]:
    return LAYOUTS.get(layout) or LAYOUTS[DEFAULT_LAYOUT]


def assign(layout: str, wanted: list[int | None]) -> list[Slot]:
    """A slot for each item: the one it asked for (if free), else the next free slot in preset order."""
    slots = slots_for(layout)
    used: set[int] = set()
    out: list[int | None] = [None] * len(wanted)
    for i, w in enumerate(wanted):
        if w is not None and 0 <= w < len(slots) and w not in used:
            out[i] = w
            used.add(w)
    for i in range(len(wanted)):
        if out[i] is None:
            free = next((k for k in range(len(slots)) if k not in used), None)
            if free is None:  # more items than slots: stack them under the last slot
                out[i] = len(slots) - 1
            else:
                out[i] = free
                used.add(free)
    return [slots[k if k is not None else 0] for k in out]
