"""Makes the bundled sound effects (worker/assets/sfx/*.wav) with numpy only — our own sounds, so there are no
licence questions (Assumed A9.2). Run `python -m studio_worker.render.sfx_synth` to write them again.
Names match shared/sfx.json: click, pop, whoosh, tick, ding, thud, swipe, type.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np

RATE = 48_000


def _t(seconds: float) -> np.ndarray:
    return np.arange(int(round(seconds * RATE))) / RATE


def _env(n: int, attack: float, decay: float) -> np.ndarray:
    t = np.arange(n) / RATE
    a = np.clip(t / max(attack, 1e-4), 0, 1)
    return a * np.exp(-t / max(decay, 1e-4))


def _noise(n: int, seed: int) -> np.ndarray:
    return np.random.default_rng(seed).uniform(-1, 1, n)


def _lowpass(x: np.ndarray, k: float) -> np.ndarray:
    y = np.empty_like(x)
    acc = 0.0
    for i, v in enumerate(x):
        acc += k * (v - acc)
        y[i] = acc
    return y


def click() -> np.ndarray:
    t = _t(0.06)
    return (0.6 * np.sin(2 * np.pi * 2200 * t) + 0.5 * _noise(len(t), 1)) * _env(len(t), 0.0005, 0.008)


def pop() -> np.ndarray:
    t = _t(0.14)
    f = 620 * np.exp(-t * 14) + 180
    return np.sin(2 * np.pi * np.cumsum(f) / RATE) * _env(len(t), 0.002, 0.04)


def whoosh() -> np.ndarray:
    t = _t(0.55)
    n = len(t)
    shape = np.sin(np.pi * t / t[-1]) ** 2
    k = 0.02 + 0.25 * shape
    x = np.zeros(n)
    acc = 0.0
    for i, v in enumerate(_noise(n, 3)):
        acc += k[i] * (v - acc)
        x[i] = acc
    return x * shape


def tick() -> np.ndarray:
    t = _t(0.05)
    return np.sin(2 * np.pi * 4200 * t) * _env(len(t), 0.0003, 0.006)


def ding() -> np.ndarray:
    t = _t(1.0)
    return (np.sin(2 * np.pi * 1320 * t) + 0.35 * np.sin(2 * np.pi * 2640 * t) + 0.15 * np.sin(2 * np.pi * 3960 * t)) * _env(len(t), 0.002, 0.25)


def thud() -> np.ndarray:
    t = _t(0.32)
    f = 90 * np.exp(-t * 6) + 45
    body = np.sin(2 * np.pi * np.cumsum(f) / RATE) * _env(len(t), 0.002, 0.08)
    return body + 0.3 * _lowpass(_noise(len(t), 4), 0.05) * _env(len(t), 0.001, 0.03)


def swipe() -> np.ndarray:
    t = _t(0.25)
    x = _noise(len(t), 5)
    hp = x - _lowpass(x, 0.15)
    return hp * np.sin(np.pi * t / t[-1]) ** 1.5


def type_() -> np.ndarray:
    out = np.zeros(int(0.34 * RATE))
    for k, at in enumerate((0.0, 0.09, 0.2)):
        c = click() * (0.8 + 0.1 * k)
        i = int(at * RATE)
        out[i : i + len(c)] += c[: len(out) - i]
    return out


SOUNDS = {"click": click, "pop": pop, "whoosh": whoosh, "tick": tick, "ding": ding, "thud": thud, "swipe": swipe, "type": type_}


def make(name: str) -> np.ndarray:
    x = SOUNDS[name]().astype(np.float32)
    peak = float(np.abs(x).max()) or 1.0
    return (x / peak * 0.8).astype(np.float32)


def write_all(folder: Path) -> list[Path]:
    from ..voice import audio

    folder.mkdir(parents=True, exist_ok=True)
    return [audio.write_wav(folder / f"{n}.wav", make(n)) for n in SOUNDS]


if __name__ == "__main__":  # pragma: no cover
    from .canvas import assets_dir

    for p in write_all(assets_dir() / "sfx"):
        print(p.name)
