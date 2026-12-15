"""G3: the Gemini photo check, from recorded-style answers only (no live calls, no real key, no money)."""

from __future__ import annotations

import json

import httpx
import pytest
from PIL import Image

from studio_worker.assets import fetch as fetch_mod
from studio_worker.assets import photo_check
from studio_worker.assets import search
from studio_worker.common.errors import JobError
from studio_worker.common.protocol import derive_keys, seal
from studio_worker.common.runner import run_job
from tests import image_fixtures as fx
from tests.fake_app import FakeApp
from tests.test_asset_auto_pick import recorded, serve

SECRET = "f" * 64
JOB = "11111111-2222-4333-8444-bbbbbbbbbbbb"
FAKE_KEY = "test-google-key-not-real"
CFG = {"model": "gemini-2.5-flash", "price_in_usd_per_mtok": 0.3, "price_out_usd_per_mtok": 2.5, "usd_inr_rate": 95, "budget_inr": 10}


def answer(shows=True, person=False, watermark=False, note="a phone on a table", t_in=600, t_out=40) -> dict:
    text = json.dumps({"shows_subject": shows, "real_person": person, "watermark": watermark, "note": note})
    return {"candidates": [{"content": {"parts": [{"text": text}]}}], "usageMetadata": {"promptTokenCount": t_in, "candidatesTokenCount": t_out}}


def gemini(replies: list, seen: list | None = None) -> httpx.Client:
    queue = list(replies)

    def handler(request: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(request)
        r = queue.pop(0) if len(queue) > 1 else queue[0]
        return r if isinstance(r, httpx.Response) else httpx.Response(200, json=r)

    return httpx.Client(transport=httpx.MockTransport(handler))


@pytest.fixture(autouse=True)
def _no_live_calls(monkeypatch):
    fetch_mod.HTTP_FACTORY = None
    search._rest_until.clear()
    search._last_call.clear()
    monkeypatch.setattr(search.time, "sleep", lambda s: None)
    monkeypatch.setattr(fetch_mod.time, "sleep", lambda s: None)
    yield
    fetch_mod.HTTP_FACTORY = None


def img() -> Image.Image:
    return Image.new("RGB", (2600, 1700), (120, 130, 140))


def test_request_keeps_the_key_in_a_header_and_sends_a_small_photo():
    seen: list[httpx.Request] = []
    v = photo_check.check(img(), "LG G5 Cam Plus", FAKE_KEY, "gemini-2.5-flash", gemini([answer()], seen))
    assert v.ok and v.tokens_in == 600 and v.tokens_out == 40
    req = seen[0]
    assert str(req.url) == "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
    assert req.headers["x-goog-api-key"] == FAKE_KEY
    assert FAKE_KEY not in str(req.url)
    body = json.loads(req.content)
    assert '"LG G5 Cam Plus"' in body["contents"][0]["parts"][1]["text"]
    assert body["generationConfig"]["responseMimeType"] == "application/json"
    assert body["generationConfig"]["thinkingConfig"] == {"thinkingBudget": 0}
    sent = Image.open(__import__("io").BytesIO(__import__("base64").b64decode(body["contents"][0]["parts"][0]["inline_data"]["data"])))
    assert max(sent.size) <= photo_check.SEND_MAX_SIDE


def test_other_models_get_no_thinking_setting():
    seen: list[httpx.Request] = []
    photo_check.check(img(), "phone", FAKE_KEY, "gemini-3-flash", gemini([answer()], seen))
    assert "thinkingConfig" not in json.loads(seen[0].content)["generationConfig"]


@pytest.mark.parametrize(
    "reply, why",
    [
        (answer(person=True, note="a man holding a phone"), "Gemini saw a real, recognisable person (it shows: a man holding a phone)"),
        (answer(shows=False, note="a Samsung phone"), 'Gemini says it does not show "LG G5" (it shows: a Samsung phone)'),
        (answer(watermark=True, note="phone with a shop logo"), "Gemini saw a watermark or text over it (it shows: phone with a shop logo)"),
        ({"candidates": [{"content": {"parts": [{"text": "not json"}]}}]}, "Gemini's answer could not be read"),
        ({"promptFeedback": {"blockReason": "OTHER"}}, "Gemini would not look at this photo"),
    ],
)
def test_photos_that_fail_say_why(reply, why):
    v = photo_check.check(img(), "LG G5", FAKE_KEY, "gemini-2.5-flash", gemini([reply]))
    assert not v.ok and v.why == why


@pytest.mark.parametrize(
    "status, body, code",
    [
        (400, {"error": {"message": "API key not valid. Please pass a valid API key.", "status": "INVALID_ARGUMENT"}}, "bad_key"),
        (403, {"error": {"status": "PERMISSION_DENIED", "details": [{"reason": "SERVICE_DISABLED"}]}}, "gemini_off"),
        (404, {"error": {"status": "NOT_FOUND"}}, "bad_model"),
        (429, {"error": {"status": "RESOURCE_EXHAUSTED"}}, "provider_quota"),
        (503, {"error": {"status": "UNAVAILABLE"}}, "provider_5xx"),
    ],
)
def test_errors_become_plain_codes_without_the_key(status, body, code):
    with pytest.raises(JobError) as e:
        photo_check.check(img(), "phone", FAKE_KEY, "gemini-2.5-flash", gemini([httpx.Response(status, json=body)]))
    assert e.value.code == code
    assert FAKE_KEY not in (e.value.detail or "")


LIMITED = "In Google Cloud → APIs & Services → Credentials → this key"
GEMINI_KEY = "or add a separate Gemini key (from Google AI Studio) in Settings → Keys"


@pytest.mark.parametrize(
    "status, body, code, words",
    [
        (403, {"error": {"status": "PERMISSION_DENIED", "details": [{"reason": "API_KEY_SERVICE_BLOCKED"}]}}, "key_limited",
         "Your Google key is limited to some Google services. " + LIMITED + " → API restrictions, add 'Generative Language API', " + GEMINI_KEY),
        (403, {"error": {"status": "PERMISSION_DENIED", "details": [{"reason": "API_KEY_HTTP_REFERRER_BLOCKED"}]}}, "key_limited", "Your Google key only works from certain websites."),
        (403, {"error": {"status": "PERMISSION_DENIED", "details": [{"reason": "API_KEY_IP_ADDRESS_BLOCKED"}]}}, "key_limited", "Your Google key only works from certain IP addresses"),
        (403, {"error": {"status": "PERMISSION_DENIED", "details": [{"reason": "SERVICE_DISABLED"}]}}, "gemini_off", "Gemini is switched off for this key's project."),
        (403, {"error": {"status": "PERMISSION_DENIED", "details": [{"@type": "x", "reason": "SOMETHING_NEW"}]}}, "bad_key", "Google refused this key for Gemini (permission denied)."),
        (400, {"error": {"status": "INVALID_ARGUMENT", "details": [{"reason": "API_KEY_INVALID"}]}}, "bad_key", "Google says this key is not valid."),
        (403, {"error": {"message": "nope"}}, "bad_key", "Google refused this key for Gemini (403)."),
        (403, "<html>not json</html>", "bad_key", "Google refused this key for Gemini (403)."),
    ],
)
def test_google_403_reasons_say_the_exact_fix(status, body, code, words):
    res = httpx.Response(status, json=body) if isinstance(body, dict) else httpx.Response(status, text=body)
    with pytest.raises(JobError) as e:
        photo_check.check(img(), "phone", FAKE_KEY, "gemini-2.5-flash", gemini([res]))
    assert e.value.code == code
    assert words in e.value.detail
    assert GEMINI_KEY in e.value.detail or code == "bad_key"


def test_only_known_words_are_read_from_the_error_body():
    body = {"error": {"status": "SECRET_STATUS_" + FAKE_KEY, "message": "project 12345 " + FAKE_KEY, "details": [{"reason": "EVIL_" + FAKE_KEY}]}}
    assert photo_check.google_error(httpx.Response(403, json=body)) == ("", "")
    with pytest.raises(JobError) as e:
        photo_check.check(img(), "phone", FAKE_KEY, "gemini-2.5-flash", gemini([httpx.Response(403, json=body)]))
    assert FAKE_KEY not in e.value.detail and "12345" not in e.value.detail


def run(tmp_path, data, keys=None):
    app = FakeApp(SECRET)
    req = {
        "job_id": JOB,
        "type": "asset.auto_pick",
        "compute": "cpu",
        "input": data,
        "sealed_keys": seal(derive_keys(SECRET).seal, JOB, keys) if keys else None,
        "callback_base": "https://app.test/api/worker",
    }
    return run_job(req, SECRET, http=app.client(), min_interval=0, scratch=tmp_path / "scratch")


def nextel(tmp_path):
    base = "https://upload.wikimedia.org/wikipedia/commons/a/ab/"
    serve(
        tmp_path,
        recorded("wikimedia-nextel.json"),
        recorded("openverse-phone.json"),
        {
            base + "Old_Nextel_store_2004.jpg": fx.jpeg_bytes(fx.detailed(), tmp_path, "a.jpg"),
            base + "Phone_tower_in_Texas.jpg": fx.jpeg_bytes(fx.detailed(), tmp_path, "d.jpg"),
        },
    )


SCENE = {"scenes": [{"scene_id": "s1", "slot": "main", "words": "Nextel phone"}]}


def test_auto_pick_skips_a_photo_with_a_person_and_takes_the_next(tmp_path, monkeypatch):
    nextel(tmp_path)
    monkeypatch.setattr(photo_check, "client", lambda: gemini([answer(person=True, note="a man in a shop"), answer()]))
    body = run(tmp_path, {**SCENE, "photo_check": CFG}, {"google_api_key": FAKE_KEY})
    assert body["status"] == "done", body
    pick = body["result"]["picks"][0]
    assert pick["found"] is True and pick["tried"] == 2
    assert pick["result"]["title"] == "Phone tower in Texas"
    assert "Old Nextel store 2004: Gemini saw a real, recognisable person (it shows: a man in a shop)." in pick["reasons"]
    # Two looks at 600 in / 40 out: $0.00028 each at $0.30 / $2.50 per million tokens.
    assert body["result"]["photo_check"]["looks"] == 2
    assert body["usage"]["unit_label"] == "photo checks" and body["usage"]["units"] == 2
    assert body["usage"]["cost_usd"] == pytest.approx(2 * (600 * 0.3 + 40 * 2.5) / 1e6, abs=1e-6)
    assert FAKE_KEY not in json.dumps(body)


@pytest.mark.parametrize(
    "reason, words",
    [
        ("SERVICE_DISABLED", "Gemini is switched off for this key's project."),
        ("API_KEY_SERVICE_BLOCKED", "Your Google key is limited to some Google services."),
        ("API_KEY_HTTP_REFERRER_BLOCKED", "Your Google key only works from certain websites."),
        ("API_KEY_IP_ADDRESS_BLOCKED", "Your Google key only works from certain IP addresses"),
    ],
)
def test_a4_auto_pick_carries_on_with_the_free_checks_when_gemini_cannot_be_asked(tmp_path, monkeypatch, reason, words):
    nextel(tmp_path)
    off = httpx.Response(403, json={"error": {"status": "PERMISSION_DENIED", "details": [{"reason": reason}]}})
    monkeypatch.setattr(photo_check, "client", lambda: gemini([off]))
    body = run(tmp_path, {"scenes": SCENE["scenes"] + [{"scene_id": "s2", "slot": "main", "words": "Nextel phone"}], "photo_check": CFG}, {"google_api_key": FAKE_KEY})
    assert body["status"] == "done", body
    picks = body["result"]["picks"]
    # Both scenes still get the first photo that passed size, sharpness and licence, each marked for a person to check.
    assert [p["found"] for p in picks] == [True, True]
    for p in picks:
        assert p["result"]["licence"] and p["result"]["credit_line"]
        assert p["unchecked"].startswith("Picked with the free checks only (size, sharpness, licence) because Gemini did not look at it — please check it.")
        assert words in p["unchecked"]
    pc = body["result"]["photo_check"]
    assert pc["looks"] == 0 and pc["unchecked"] == 2 and pc["cost_inr"] == 0
    assert words in pc["stopped"]
    assert pc["note"].startswith("Gemini was skipped: The Gemini photo check could not run.")
    assert pc["note"].endswith("2 photos were picked with the free checks only (size, sharpness, licence, credit) — please check them.")
    # No look happened, so the money set aside settles at ₹0 (rule 4).
    assert body["usage"]["cost_inr"] == 0 and body["usage"]["cost_usd"] == 0 and body["usage"]["units"] == 0
    assert FAKE_KEY not in json.dumps(body)


def test_a4_no_key_at_all_still_picks_with_the_free_checks(tmp_path, monkeypatch):
    nextel(tmp_path)
    monkeypatch.setattr(photo_check, "client", lambda: gemini([answer()]))
    body = run(tmp_path, {**SCENE, "photo_check": CFG})
    pick = body["result"]["picks"][0]
    assert pick["found"] is True and "unchecked" in pick
    assert body["result"]["photo_check"]["key"] is None


def test_auto_pick_stops_checking_at_the_money_set_aside(tmp_path, monkeypatch):
    nextel(tmp_path)
    monkeypatch.setattr(photo_check, "client", lambda: gemini([answer(shows=False)]))
    body = run(tmp_path, {**SCENE, "photo_check": {**CFG, "budget_inr": 0.03}}, {"google_api_key": FAKE_KEY})
    pick = body["result"]["picks"][0]
    # The first look was paid for and said no; the money is then used up, so the next photo is picked unchecked.
    assert pick["found"] is True and pick["tried"] == 2
    assert "money set aside for the Gemini photo check was used up" in pick["unchecked"]
    assert body["result"]["photo_check"]["looks"] == 1
    assert body["usage"]["units"] == 1 and body["usage"]["cost_inr"] > 0


def test_auto_pick_without_the_check_is_unchanged(tmp_path, monkeypatch):
    nextel(tmp_path)
    monkeypatch.setattr(photo_check, "client", lambda: pytest.fail("Gemini must not be asked"))
    body = run(tmp_path, SCENE)
    assert body["result"]["picks"][0]["found"] is True
    assert "photo_check" not in body["result"]


GEMINI_KEY_VALUE = "test-gemini-key-not-real"


@pytest.mark.parametrize(
    "cfg_key, keys, header",
    [
        ("gemini", {"gemini_api_key": GEMINI_KEY_VALUE, "google_api_key": FAKE_KEY}, GEMINI_KEY_VALUE),
        (None, {"gemini_api_key": GEMINI_KEY_VALUE, "google_api_key": FAKE_KEY}, GEMINI_KEY_VALUE),
        ("gemini", {"google_api_key": FAKE_KEY}, FAKE_KEY),
        ("google", {"gemini_api_key": GEMINI_KEY_VALUE, "google_api_key": FAKE_KEY}, FAKE_KEY),
    ],
)
def test_a4_the_gemini_key_is_used_before_the_google_key(tmp_path, monkeypatch, cfg_key, keys, header):
    nextel(tmp_path)
    seen: list[httpx.Request] = []
    monkeypatch.setattr(photo_check, "client", lambda: gemini([answer()], seen))
    cfg = {**CFG, **({"key": cfg_key} if cfg_key else {})}
    body = run(tmp_path, {**SCENE, "photo_check": cfg}, keys)
    assert body["status"] == "done", body
    assert seen and all(r.headers["x-goog-api-key"] == header for r in seen)
    assert GEMINI_KEY_VALUE not in json.dumps(body) and FAKE_KEY not in json.dumps(body)


def test_a4_a_refused_gemini_key_is_worded_for_the_gemini_key(tmp_path, monkeypatch):
    nextel(tmp_path)
    blocked = httpx.Response(403, json={"error": {"status": "PERMISSION_DENIED", "details": [{"reason": "API_KEY_SERVICE_BLOCKED"}]}})
    monkeypatch.setattr(photo_check, "client", lambda: gemini([blocked]))
    body = run(tmp_path, {**SCENE, "photo_check": {**CFG, "key": "gemini"}}, {"gemini_api_key": GEMINI_KEY_VALUE})
    stopped = body["result"]["photo_check"]["stopped"]
    assert "Your Gemini key is limited to some Google services" in stopped
    assert "add a separate Gemini key" not in stopped
