"""Modal's pip_install_from_requirements copies only the named file into the image build,
so a requirements file used by modal_app.py must not include another one with `-r`."""
import re
from pathlib import Path

WORKER = Path(__file__).resolve().parents[1]


def test_modal_requirements_have_no_includes():
    for name in ("requirements-cpu.txt", "requirements-gpu.txt"):
        for line in (WORKER / name).read_text().splitlines():
            assert not line.strip().startswith(("-r", "--requirement", "-c")), f"{name}: {line}"


def test_gpu_image_installs_cpu_list_first():
    src = (WORKER / "modal_app.py").read_text()
    gpu = src[src.index("gpu_image = ("):]
    assert gpu.index('"requirements-cpu.txt"') < gpu.index('"requirements-gpu.txt"')


def test_opencv_pinned_below_5_for_numpy_1():
    # The GPU image's voice library (chatterbox-tts) needs numpy<2; OpenCV 5.x needs numpy>=2.
    line = next(l for l in (WORKER / "requirements-cpu.in").read_text().splitlines() if l.startswith("opencv-python-headless"))
    assert "<4.11" in line or "<5" in line, line
    pinned = next(l for l in (WORKER / "requirements-cpu.txt").read_text().splitlines() if l.startswith("opencv-python-headless"))
    assert pinned.startswith("opencv-python-headless==4.10."), pinned


def _pins(name: str) -> dict[str, str]:
    out = {}
    for line in (WORKER / name).read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        # Code review 24/12/2026, finding 4: one exact version per library, nothing left to chance at deploy time.
        assert re.fullmatch(r"[a-z0-9][a-z0-9.-]*==[A-Za-z0-9.+!-]+", line), f"{name}: not an exact version: {line}"
        lib, version = line.split("==")
        assert lib not in out, f"{name}: {lib} is listed twice"
        out[lib] = version
    return out


def test_every_library_is_pinned_to_one_exact_version():
    for name in ("requirements-cpu.txt", "requirements-gpu.txt", "requirements-dev.txt"):
        assert len(_pins(name)) > 20, name


def test_pinned_lists_cover_the_loose_lists():
    for kind in ("cpu", "gpu", "dev"):
        pins = _pins(f"requirements-{kind}.txt")
        for line in (WORKER / f"requirements-{kind}.in").read_text().splitlines():
            if not line.strip() or line.startswith("#"):
                continue
            lib = re.split(r"[<>=!~ ]", line.strip(), maxsplit=1)[0].lower().replace("_", "-")
            if kind == "gpu" and lib == "faster-whisper":
                continue  # already installed by the CPU list, so the GPU step adds nothing for it
            assert lib in pins, f"requirements-{kind}.txt is missing {lib}"


def test_gpu_image_keeps_numpy_below_2():
    assert _pins("requirements-gpu.txt")["numpy"].startswith("1."), "the voice library needs numpy below 2"


def test_tests_run_on_the_same_versions_as_the_cpu_image():
    cpu, dev = _pins("requirements-cpu.txt"), _pins("requirements-dev.txt")
    for lib in ("httpx", "fastapi", "numpy", "pillow", "opencv-python-headless", "cryptography", "anthropic"):
        assert cpu[lib] == dev[lib], f"{lib}: the CPU image has {cpu[lib]} but tests run on {dev[lib]}"


def test_photo_downloads_can_still_pin_their_connection():
    # assets/fetch.py pins each photo download to the address it checked by reaching into httpx's connection pool.
    # That is not a public part of httpx, so this fails loudly if a new httpx version moves it — before a deploy,
    # not as a silent loss of the check against internal addresses.
    import httpx

    transport = httpx.HTTPTransport()
    assert hasattr(transport, "_pool") and hasattr(transport._pool, "_network_backend")  # noqa: SLF001
