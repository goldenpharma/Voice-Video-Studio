import json
import threading
import time

from fastapi.testclient import TestClient

from studio_worker.common.protocol import derive_keys, signed_headers
from studio_worker.common.runner import run_job
from studio_worker.server import create_app
from tests.fake_app import FakeApp

SECRET = "d" * 64
JOB = "11111111-2222-4333-8444-555555555555"


def make(fake: FakeApp | None = None):
    accepted, cancelled, threads = [], [], []

    def dispatch(req):
        accepted.append(req)
        if fake:
            t = threading.Thread(target=run_job, args=(req, SECRET), kwargs={"http": fake.client(), "min_interval": 0})
            t.start()
            threads.append(t)

    app = create_app(lambda: SECRET, dispatch, cancelled.append)
    return TestClient(app), accepted, cancelled, threads


def post(client, path, body, secret=SECRET, now=None):
    raw = json.dumps(body)
    return client.post(path, content=raw, headers=signed_headers(derive_keys(secret).sign, raw, now=now))


def job_body(**kw):
    return {"job_id": JOB, "type": "system.ping", "compute": "cpu", "input": {"pause": 0}, "sealed_keys": None, "callback_base": "https://app.test/api/worker", **kw}


def test_health_is_open():
    client, *_ = make()
    r = client.get("/health")
    assert r.status_code == 200 and r.json()["ok"] is True and r.json()["version"]


def test_wrong_secret_old_time_and_missing_signature_are_refused():
    client, accepted, cancelled, _ = make()
    assert post(client, "/jobs", job_body(), secret="wrong").status_code == 401
    assert post(client, "/jobs", job_body(), now=time.time() - 400).json()["error"] == "old_timestamp"
    assert client.post("/jobs", content=json.dumps(job_body())).status_code == 401
    assert post(client, f"/jobs/{JOB}/cancel", {}, secret="wrong").status_code == 401
    assert accepted == [] and cancelled == []


def test_bad_bodies_are_refused():
    client, accepted, *_ = make()
    assert post(client, "/jobs", job_body(job_id="nope")).status_code == 400
    assert post(client, "/jobs", job_body(type="Bad Type")).status_code == 400
    assert post(client, "/jobs", job_body(compute="tpu")).status_code == 400
    assert accepted == []


def test_accepts_at_once_and_runs_in_background():
    fake = FakeApp(SECRET)
    client, accepted, _, threads = make(fake)
    r = post(client, "/jobs", job_body())
    assert r.status_code == 202 and r.json() == {"accepted": True}
    for t in threads:
        t.join(10)
    assert fake.routes()[-1] == "complete"


def test_cancel_reaches_the_dispatcher():
    client, _, cancelled, _ = make()
    assert post(client, f"/jobs/{JOB}/cancel", {"job_id": JOB}).status_code == 200
    assert cancelled == [JOB]


def test_local_server_module_builds(monkeypatch):
    import local_server

    app, d = local_server.build(secret=SECRET, app_base_url="http://localhost:3000")
    assert TestClient(app).get("/health").status_code == 200
    d.cancel("unknown")  # no error
