"""Phase 16: upload.pack_zip (the YouTube Studio hand-off zip)."""

from __future__ import annotations

import io
import json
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


# ---------------------------------------------------------------- youtube.upload (recorded YouTube answers, no real calls)

import pytest  # noqa: E402

from studio_worker.common.protocol import derive_keys, seal  # noqa: E402
from studio_worker.jobs import upload as upload_jobs  # noqa: E402
from studio_worker.youtube import client as yt_client  # noqa: E402
from studio_worker.youtube.mock import VIDEO_ID, FakeYouTube  # noqa: E402

TOKEN = "ya29.ACCESS-SECRET"
YT_INPUT = {
    "upload_id": "u1",
    "channel_slug": "handset-graveyard",
    "title": "Why Dead Phone Carriers Failed",
    "description": "Hook.\n\n0:00 Intro\n1:00 Rise\n3:20 Fall",
    "tags": ["dead phones", "carriers"],
    "category_id": "28",
    "language": "en-US",
    "publish_at": "2026-12-11T18:30:00.000Z",
    "made_for_kids": False,
    "contains_synthetic_media": True,
    "thumb_ext": "png",
    "audit_approved": True,
}


@pytest.fixture
def small_chunks(monkeypatch):
    monkeypatch.setattr(yt_client, "CHUNK", 4)  # 10 bytes → three pieces


def yt_run(tmp_path, fake: FakeYouTube, data=None, token=TOKEN):
    app = FakeApp(SECRET)
    app.files["projects/p/render_full/v.mp4"] = b"0123456789"
    app.files["projects/p/thumbnail/a.png"] = b"PNGA"
    upload_jobs.YT_HTTP = fake.client()
    try:
        body = run(
            app,
            {**YT_INPUT, **(data or {}), "file_urls": {"video": "https://app.test/files/projects/p/render_full/v.mp4", "thumb": "https://app.test/files/projects/p/thumbnail/a.png"}},
            tmp_path,
            "youtube.upload",
            keys=seal(derive_keys(SECRET).seal, JOB, {"youtube_access_token": token}) if token else None,
        )
    finally:
        upload_jobs.YT_HTTP = None
    return app, body


def test_youtube_upload_is_registered_on_the_cpu_pool():
    assert COMPUTE["youtube.upload"] == "cpu" and "youtube.upload" in REGISTRY


def test_uploads_private_with_publish_time_in_8mb_style_pieces_then_sets_thumbnail_a(tmp_path, small_chunks):
    fake = FakeYouTube()
    app, body = yt_run(tmp_path, fake)
    assert body["status"] == "done", body
    assert body["result"] == {"upload_id": "u1", "video_id": VIDEO_ID, "thumbnail_set": True, "summary": "Scheduled on YouTube."}
    assert bytes(fake.received) == b"0123456789" and fake.thumb == b"PNGA"
    s, st = fake.meta["snippet"], fake.meta["status"]
    assert s["title"] == "Why Dead Phone Carriers Failed" and s["defaultLanguage"] == "en-US" and s["defaultAudioLanguage"] == "en-US"
    assert st == {"privacyStatus": "private", "publishAt": "2026-12-11T18:30:00.000Z", "selfDeclaredMadeForKids": False, "containsSyntheticMedia": True, "embeddable": True}
    puts = [r for r in fake.requests if r.method == "PUT"]
    assert [r.headers["content-range"] for r in puts] == ["bytes 0-3/10", "bytes 4-7/10", "bytes 8-9/10"]
    assert all(r.headers["authorization"] == f"Bearer {TOKEN}" for r in fake.requests)
    # Rule 14: no captions; rule 13: no A/B test call.
    assert not any("captions" in str(r.url) for r in fake.requests)
    assert len(fake.requests) == 1 + 3 + 1
    # The token is never in what goes back to the app.
    assert TOKEN not in json.dumps(app.calls) and TOKEN not in json.dumps(body)
    assert any("Uploading to YouTube" in str(b.get("message")) for r, b in app.calls if r == "progress")


def test_a_5xx_piece_is_retried_once_after_asking_youtube_how_much_it_has(tmp_path, small_chunks):
    fake = FakeYouTube(fail={"chunk": [503]})
    _, body = yt_run(tmp_path, fake)
    assert body["status"] == "done" and bytes(fake.received) == b"0123456789"
    assert any(r.headers.get("content-range") == "bytes */10" for r in fake.requests)


def test_two_5xx_answers_fail_with_a_retryable_code(tmp_path, small_chunks):
    _, body = yt_run(tmp_path, FakeYouTube(fail={"chunk": [503, 500]}))
    assert body["status"] == "failed" and body["error_code"] == "provider_5xx"


def test_quota_and_expired_sign_in_read_plain_codes(tmp_path):
    _, body = yt_run(tmp_path, FakeYouTube(fail={"start": [403]}))
    assert body["error_code"] == "yt_quota"
    _, body = yt_run(tmp_path, FakeYouTube(fail={"start": [401]}))
    assert body["error_code"] == "yt_auth"
    _, body = yt_run(tmp_path, FakeYouTube(fail={"start": [400]}))
    assert body["error_code"] == "yt_rejected"


def test_a_refused_thumbnail_does_not_undo_the_upload(tmp_path):
    _, body = yt_run(tmp_path, FakeYouTube(fail={"thumb": [400]}))
    assert body["status"] == "done" and body["result"]["thumbnail_set"] is False
    assert "Set thumbnail A in YouTube Studio" in body["result"]["summary"]


def test_without_the_sealed_token_nothing_is_sent(tmp_path):
    fake = FakeYouTube()
    _, body = yt_run(tmp_path, fake, token=None)
    assert body["status"] == "failed" and body["error_code"] == "missing_key"
    assert fake.requests == []


@pytest.mark.parametrize("flag", [None, False, "true", 1])
def test_without_the_apps_audit_approved_flag_nothing_is_sent(tmp_path, flag):
    fake = FakeYouTube()
    data = {"audit_approved": flag}
    _, body = yt_run(tmp_path, fake, data=data)
    assert body["status"] == "failed" and body["error_code"] == "audit_off"
    assert fake.requests == []


def test_tamil_channel_sets_tamil_language():
    meta = yt_client.metadata({**YT_INPUT, "language": "ta", "contains_synthetic_media": False})
    assert meta["snippet"]["defaultLanguage"] == "ta" and meta["status"]["containsSyntheticMedia"] is False
