"""Modal's pip_install_from_requirements copies only the named file into the image build,
so a requirements file used by modal_app.py must not include another one with `-r`."""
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
    line = next(l for l in (WORKER / "requirements-cpu.txt").read_text().splitlines() if l.startswith("opencv-python-headless"))
    assert "<4.11" in line or "<5" in line, line
