import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

from studio_worker.common.cache import purge_older_than

ROOT = Path(__file__).resolve().parents[1]


def test_dry_run_prints_the_plan_without_modal():
    out = subprocess.run([sys.executable, str(ROOT / "modal_app.py"), "--dry-run"], capture_output=True, text=True, check=True)
    s = json.loads(out.stdout)
    assert s["app"] == "dhamaka-worker"
    assert s["secret"] == "dhamaka-worker"
    assert s["pools"]["run_cpu"]["cpu"] == 8 and s["pools"]["run_cpu"]["memory_mb"] == 16384
    assert s["pools"]["run_gpu"]["gpu"] == "T4"
    assert s["pools"]["run_cpu"]["timeout"] == 1800
    assert s["idle_seconds"] == 120
    assert s["volumes"] == {"/vol/models": "dhamaka-models", "/vol/cache": "dhamaka-cache"}
    assert "SUPABASE" not in out.stdout.upper()


def test_modal_app_imports_and_defines_every_function():
    pytest.importorskip("modal")
    import importlib

    mod = importlib.import_module("modal_app")
    for name in ("run_cpu", "run_gpu", "purge_cache", "web"):
        assert hasattr(mod, name), name
    assert mod.app.name == "dhamaka-worker"


def test_the_worker_never_reads_the_database_master_key():
    for p in [ROOT / "modal_app.py", ROOT / "local_server.py", *(ROOT / "studio_worker").rglob("*.py")]:
        assert "SERVICE_ROLE" not in p.read_text(encoding="utf-8").upper(), p


def test_purge_cache_deletes_only_files_older_than_24_hours(tmp_path):
    old = tmp_path / "scratch" / "job1" / "a.wav"
    new = tmp_path / "scratch" / "job2" / "b.wav"
    for p in (old, new):
        p.parent.mkdir(parents=True)
        p.write_bytes(b"x")
    now = time.time()
    os.utime(old, (now - 25 * 3600, now - 25 * 3600))
    os.utime(old.parent, (now - 25 * 3600, now - 25 * 3600))
    assert purge_older_than(tmp_path, 24, now) == 1
    assert not old.exists() and new.exists()
    assert purge_older_than(tmp_path / "missing", 24, now) == 0

def test_model_cache_folders_are_not_image_env():
    # Image env pointing into a volume made Modal fail GPU starts ("cannot mount volume on non-empty path").
    src = (ROOT / "modal_app.py").read_text(encoding="utf-8")
    env_block = src.split("ENV = {", 1)[1].split("}", 1)[0]
    for name in ("HF_HOME", "TORCH_HOME", "XDG_CACHE_HOME"):
        assert name not in env_block, name
    assert "os.environ.update(MODEL_CACHE_ENV)" in src
