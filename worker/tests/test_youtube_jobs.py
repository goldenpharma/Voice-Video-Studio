"""Phase 16: upload.pack_zip (the YouTube Studio hand-off zip)."""

from __future__ import annotations

import io
import zipfile

from studio_worker.common.runner import run_job
from studio_worker.jobs import COMPUTE, REGISTRY
from tests.fake_app import FakeApp

SECRET = "f" * 64
JOB = "11111111-2222-4333-8444-161616161616"
TEXTS = {
    "description.txt": "Hook line.\r\n\r\n0:00 Intro\n1:00 Rise\n3:20 Fall",
    "tags.txt": "dead phones, carriers,",
    "titles.txt": "A: One\nB: Two\nC: Three\n",
    "transcript.txt": "One. Two. Three.",
    "pinned-comment.txt": "Which carrier did you use?",
    "settings.txt": "Video language: English (United States)",
    "credits.txt": "Photo — CC BY 2.0",
    "evil.sh": "rm -rf /",
}


def run(app: FakeApp, data: dict, tmp_path, job_type: str, keys=None):
    req = {"job_id": JOB, "type": job_type, "compute": "cpu", "input": data, "sealed_keys": keys, "callback_base": "https://app.test/api/worker"}
    return run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "scratch")


def test_registered_on_the_cpu_pool():
    assert COMPUTE["upload.pack_zip"] == "cpu" and "upload.pack_zip" in REGISTRY


def test_pack_zip_holds_the_video_thumbnails_and_only_the_known_text_files(tmp_path):
    app = FakeApp(SECRET)
    app.files["projects/p/render_full/v.mp4"] = b"VIDEO"
    app.files["projects/p/thumbnail/a.png"] = b"PNGA"
    app.files["projects/p/thumbnail/c.jpg"] = b"JPGC"
    data = {
        "upload_id": "u1",
        "stem": "dead-phone-carriers",
        "texts": TEXTS,
        "file_urls": {
            "video": "https://app.test/files/projects/p/render_full/v.mp4",
            "thumb_A": "https://app.test/files/projects/p/thumbnail/a.png",
            "thumb_C": "https://app.test/files/projects/p/thumbnail/c.jpg",
        },
    }
    body = run(app, data, tmp_path, "upload.pack_zip")
    assert body["status"] == "done", body
    z = zipfile.ZipFile(io.BytesIO(app.storage[body["result"]["zip_path"]]))
    names = z.namelist()
    assert names[:3] == ["dead-phone-carriers.mp4", "thumbnail-A.png", "thumbnail-C.jpg"]
    assert sorted(names[3:]) == sorted(n for n in TEXTS if n.endswith(".txt"))
    assert "evil.sh" not in names and not any(n.endswith(".srt") for n in names)
    assert z.read("dead-phone-carriers.mp4") == b"VIDEO"
    assert z.read("description.txt").decode() == "Hook line.\n\n0:00 Intro\n1:00 Rise\n3:20 Fall"
    assert [f["kind"] for f in body["files"]] == ["upload_zip"]
    assert body["result"]["upload_id"] == "u1" and body["result"]["thumbnails"] == 2


def test_pack_zip_without_the_video_fails_in_plain_words(tmp_path):
    body = run(FakeApp(SECRET), {"upload_id": "u1", "texts": {}, "file_urls": {}}, tmp_path, "upload.pack_zip")
    assert body["status"] == "failed" and body["error_code"] == "input_missing"
