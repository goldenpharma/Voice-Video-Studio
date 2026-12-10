"""A made-up 3-minute alignment for the Shorts tests: sentences with times, silence-confirmed pauses, chapters and
scenes, laid out like a built doodle video's timings (Phase 5 shape)."""

from __future__ import annotations

# (text, seconds of speech, pause after)
LINES = [
    ("Welcome back to the channel.", 2.5, 0.8),
    ("Today we look at a phone that should have won.", 3.5, 0.45),
    ("It had every feature people asked for.", 3.0, 0.45),
    ("And it still sold almost nothing.", 3.0, 0.2),
    ("So the company kept spending on adverts.", 3.5, 0.45),
    ("They hoped the shops would sell it for them.", 3.5, 0.45),
    ("This went on for two long years.", 3.0, 0.9),
    # Chapter 2 — a strong hook.
    ("Why did a phone with 12 million fans fail so fast?", 4.0, 0.7),
    ("The answer starts with a single meeting in a small office.", 4.5, 0.45),
    ("The engineers wanted to wait another year.", 3.5, 0.45),
    ("The managers wanted it on shelves for the holidays.", 4.0, 0.45),
    ("They shipped it with a battery that lasted four hours.", 4.0, 0.45),
    ("Reviewers noticed on the first day.", 3.0, 0.45),
    ("Sales dropped by half within a month.", 3.0, 0.45),
    ("Nobody inside wanted to say it out loud.", 3.5, 1.0),
    # Chapter 3.
    ("But the real mistake came later.", 3.0, 0.7),
    ("The fix was ready by spring.", 2.5, 0.45),
    ("It was never sent to the phones already sold.", 3.5, 0.45),
    ("Owners waited and waited for an update.", 3.5, 0.45),
    ("Then they switched to a rival brand.", 3.0, 0.45),
    ("Most never came back.", 2.0, 0.45),
    ("The brand lost the people who loved it most.", 3.5, 0.45),
    ("That is the part nobody talks about.", 3.0, 0.45),
    ("A good phone is not enough.", 2.5, 0.45),
    ("You also have to keep your promises.", 3.0, 0.45),
    ("Here is what happened next.", 2.0, 0.9),
    # Chapter 4.
    ("The company tried one last plan.", 3.0, 0.7),
    ("They cut the price in every store.", 3.0, 0.45),
    ("The shelves were still full in the summer.", 3.5, 0.45),
    ("Shop owners stopped ordering more boxes.", 3.5, 0.45),
    ("The factory slowed down to a single line.", 3.5, 0.45),
    ("Workers were moved to other products.", 3.0, 0.45),
    ("The website went quiet for weeks.", 3.0, 0.45),
    ("Fans wrote letters asking for news.", 3.0, 0.45),
    ("None of them got an answer.", 2.5, 0.45),
    ("By winter the phone was gone.", 2.5, 0.45),
    ("It ended without a word.", 2.0, 1.0),
    # Chapter 5.
    ("What can a new brand learn from this?", 3.0, 0.7),
    ("First, a launch date is not a promise to buyers.", 4.0, 0.45),
    ("Second, a fix that never ships does not count.", 4.0, 0.45),
    ("Third, the people who love you are the ones you lose first.", 4.5, 0.45),
    ("Every one of these mistakes was easy to see.", 3.5, 0.45),
    ("The team saw them and moved on anyway.", 3.0, 0.45),
    ("Keep that in mind next time you buy a phone.", 3.5, 0.45),
    ("Thanks for watching.", 1.5, 0.6),
]
CHAPTER_STARTS = {0, 7, 15, 27, 38}


def alignment(lead: float = 0.4) -> dict:
    sentences, pauses = [], []
    t = lead
    pauses.append([0.0, lead])
    for k, (text, speak, gap) in enumerate(LINES):
        sentences.append({"text": text, "t0": round(t, 3), "t1": round(t + speak, 3), **({"chapter_start": True} if k in CHAPTER_STARTS else {})})
        t += speak
        pauses.append([round(t, 3), round(t + gap, 3)])
        t += gap
    duration = round(t, 3)
    # A scene every 3.5 s (built doodle video).
    scenes, s = [], 0.0
    while s < duration:
        scenes.append({"t0": round(s, 3), "t1": round(min(duration, s + 3.5), 3)})
        s += 3.5
    return {"sentences": sentences, "pauses": pauses, "duration": duration, "scenes": scenes}
