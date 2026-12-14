"""Fix 21 (live English sample, 11/12/2026): Wikimedia refused full-size originals. Thumbnails of up to 3,840 px,
a policy User-Agent, Retry-After, plain reasons, and Openverse pacing — from recorded answers only (no live calls)."""

import logging

import httpx
import pytest

from studio_worker.assets import fetch as fetch_mod
from studio_worker.assets import search
from studio_worker.common.runner import run_job
from tests import image_fixtures as fx
from tests.fake_app import FakeApp

SECRET = "f" * 64
JOB = "11111111-2222-4333-8444-777777777777"
ORIGINAL = "https://upload.wikimedia.org/wikipedia/commons/1/11/Nokia-NGage-LL.jpg"
PICKED = ORIGINAL + "?utm_source=commons.wikimedia.org&utm_campaign=index&utm_content=original"
THUMB = "https://upload.wikimedia.org/wikipedia/commons/thumb/1/11/Nokia-NGage-LL.jpg/3840px-Nokia-NGage-LL.jpg"


def commons_answer(width: int, height: int, thumb_width: int = 3840) -> dict:
    """What the Commons API answers for prop=imageinfo&iiprop=url|size&iiurlwidth=3840 (formatversion 2)."""
    tw = min(width, thumb_width)
    return {
        "batchcomplete": True,
        "query": {
            "pages": [
                {
                    "pageid": 1234,
                    "ns": 6,
                    "title": "File:Nokia-NGage-LL.jpg",
                    "imageinfo": [
                        {
                            "size": 2_900_000,
                            "width": width,
                            "height": height,
                            "thumburl": THUMB if width > thumb_width else ORIGINAL,
                            "thumbwidth": tw,
                            "thumbheight": round(height * tw / width),
                            "url": ORIGINAL,
                            "descriptionurl": "https://commons.wikimedia.org/wiki/File:Nokia-NGage-LL.jpg",
                        }
                    ],
                }
            ]
        },
    }


@pytest.fixture(autouse=True)
def _no_live_calls(monkeypatch, tmp_path):
    monkeypatch.setenv("WORKER_PROXY_DIR", str(tmp_path / "proxies"))
    slept: list[float] = []
    monkeypatch.setattr(fetch_mod.time, "sleep", lambda s: slept.append(s))
    search._rest_until.clear()
    search._last_call.clear()
    fetch_mod.HTTP_FACTORY = None
    yield slept
    fetch_mod.HTTP_FACTORY = None


def serve(answers):
    """answers: {url or 'commons-api': [responses...]} — each answers in order, the last repeats; others 404."""
    seen: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        seen.append((url, request.headers.get("user-agent", "")))
        key = "commons-api" if request.url.host == "commons.wikimedia.org" else "openverse" if request.url.host == "api.openverse.org" else url
        queue = answers.get(key)
        if not queue:
            return httpx.Response(404)
        return queue.pop(0) if len(queue) > 1 else queue[0]

    fetch_mod.HTTP_FACTORY = lambda: httpx.Client(transport=httpx.MockTransport(handler))
    return seen


def ingest(tmp_path, url):
    app = FakeApp(SECRET)
    req = {"job_id": JOB, "type": "asset.ingest", "compute": "cpu", "input": {"asset_id": "a1", "kind": "photo", "source_url": url}, "sealed_keys": None, "callback_base": "https://app.test/api/worker"}
    return run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "scratch")


def test_user_agent_follows_the_wikimedia_policy_without_personal_details():
    ua = fetch_mod.USER_AGENT
    assert ua.startswith("DhamakaStudio/1.0 (https://github.com/goldenpharma/Voice-Video-Studio)")
    assert "@" not in ua


def test_tracking_parts_are_dropped_and_other_parts_kept():
    assert fetch_mod.clean_url(PICKED) == ORIGINAL
    assert fetch_mod.clean_url("https://x.org/a.jpg?w=2&utm_medium=y") == "https://x.org/a.jpg?w=2"
    assert fetch_mod.clean_url("https://x.org/a.jpg?w=2") == "https://x.org/a.jpg?w=2"


def test_a_big_wikimedia_original_is_fetched_as_a_3840_px_thumbnail_that_passes_full_frame(tmp_path):
    seen = serve({"commons-api": [httpx.Response(200, json=commons_answer(4500, 3000))], THUMB: [httpx.Response(200, content=fx.jpeg_bytes(fx.detailed(3840, 2560), tmp_path))]})
    body = ingest(tmp_path, PICKED)
    assert body["status"] == "done", body
    urls = [u for u, _ in seen]
    assert THUMB in urls and ORIGINAL not in urls
    assert not any("utm_" in u for u in urls)
    assert all(ua == fetch_mod.USER_AGENT for _, ua in seen)
    assert body["result"]["width"] == 3840 and body["result"]["gate"] == "pass"


def test_a_wikimedia_original_of_3840_px_or_less_is_fetched_as_it_is(tmp_path):
    seen = serve({"commons-api": [httpx.Response(200, json=commons_answer(3000, 2000))], ORIGINAL: [httpx.Response(200, content=fx.jpeg_bytes(fx.detailed(3000, 2000), tmp_path))]})
    body = ingest(tmp_path, PICKED)
    assert body["status"] == "done", body
    assert [u for u, _ in seen if "upload.wikimedia.org" in u] == [ORIGINAL]


def test_without_the_commons_api_the_thumbnail_address_is_built(tmp_path):
    seen = serve({"commons-api": [httpx.Response(503)], THUMB: [httpx.Response(200, content=fx.jpeg_bytes(fx.detailed(3840, 2560), tmp_path))]})
    body = ingest(tmp_path, ORIGINAL)
    assert body["status"] == "done", body
    assert [u for u, _ in seen if "upload.wikimedia.org" in u] == [THUMB]
    tif = fetch_mod.built_thumb("https://upload.wikimedia.org/wikipedia/commons/a/ab/Scan.tif")
    assert tif == "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Scan.tif/3840px-Scan.tif.jpg"


def test_if_the_thumbnail_fails_the_original_is_tried(tmp_path):
    seen = serve(
        {
            "commons-api": [httpx.Response(200, json=commons_answer(4500, 3000))],
            THUMB: [httpx.Response(404)],
            ORIGINAL: [httpx.Response(200, content=fx.jpeg_bytes(fx.detailed(4500, 3000), tmp_path))],
        }
    )
    body = ingest(tmp_path, ORIGINAL)
    assert body["status"] == "done", body
    assert [u for u, _ in seen if "upload.wikimedia.org" in u] == [THUMB, THUMB, ORIGINAL]


def test_429_waits_for_retry_after_at_most_20_seconds(tmp_path, _no_live_calls):
    slept = _no_live_calls
    serve({"commons-api": [httpx.Response(200, json=commons_answer(3000, 2000))], ORIGINAL: [httpx.Response(429, headers={"Retry-After": "7"}), httpx.Response(200, content=fx.jpeg_bytes(fx.detailed(3000, 2000), tmp_path))]})
    assert ingest(tmp_path, ORIGINAL)["status"] == "done"
    assert slept == [7.0]
    res = httpx.Response(503, headers={"Retry-After": "120"})
    assert fetch_mod.retry_after(res, 1.0) == 20.0
    assert fetch_mod.retry_after(httpx.Response(429), 1.0) == 1.0
    assert fetch_mod.retry_after(httpx.Response(404, headers={"Retry-After": "9"}), 1.0) == 1.0


def test_the_job_error_says_the_real_reason(tmp_path):
    serve({"commons-api": [httpx.Response(200, json=commons_answer(3000, 2000))], ORIGINAL: [httpx.Response(429)]})
    body = ingest(tmp_path, ORIGINAL)
    assert (body["status"], body["error_code"]) == ("failed", "download_failed")
    assert body["error_detail"] == "Wikimedia answered 429 - too many requests"
    assert fetch_mod.status_reason("https://example.com/a.jpg", 403) == "example.com answered 403 - refused the download"


def test_openverse_429_is_retried_after_retry_after_then_rested_and_logged(caplog, _no_live_calls):
    slept = _no_live_calls
    serve({"openverse": [httpx.Response(429, headers={"Retry-After": "3"}), httpx.Response(200, json={"results": []})]})
    out, why = search.search_with_reason("openverse", "Nokia N-Gage")
    assert out is not None and why is None
    assert 3.0 in slept
    serve({"openverse": [httpx.Response(429)]})
    with caplog.at_level(logging.WARNING):
        out, why = search.search_with_reason("openverse", "Nokia N-Gage")
    assert out is None and why == "Openverse answered 429 - too many requests"
    assert "photo search openverse answered HTTP 429" in caplog.text
    # Rested: the next search does not call Openverse at all.
    seen = serve({"openverse": [httpx.Response(200, json={"results": []})]})
    out, why = search.search_with_reason("openverse", "Nokia")
    assert out is None and "resting" in (why or "") and seen == []


def test_openverse_calls_are_spaced_and_send_the_policy_user_agent(_no_live_calls):
    slept = _no_live_calls
    seen = serve({"openverse": [httpx.Response(200, json={"results": []})]})
    search.search_with_reason("openverse", "a")
    search.search_with_reason("openverse", "b")
    assert len(seen) == 2 and all(ua == fetch_mod.USER_AGENT for _, ua in seen)
    assert slept and 0 < slept[-1] <= search.MIN_GAP["openverse"]
