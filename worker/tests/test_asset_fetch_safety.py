"""Phase 8 fix: photo downloads cannot reach internal machines (numeric host spellings, DNS, redirects)."""

import httpx
import pytest

from studio_worker.assets import fetch as fetch_mod
from studio_worker.common.errors import JobError

INTERNAL = {"169.254.169.254.nip.io": ["169.254.169.254"], "sneaky.example": ["93.184.216.34", "10.0.0.5"], "mapped.example": ["::ffff:127.0.0.1"]}


@pytest.fixture(autouse=True)
def _resolver(monkeypatch):
    monkeypatch.setattr(fetch_mod, "RESOLVER", lambda host, port: INTERNAL.get(host, ["93.184.216.34"]))
    fetch_mod.HTTP_FACTORY = None
    yield
    fetch_mod.HTTP_FACTORY = None


@pytest.mark.parametrize(
    "url",
    [
        "http://2130706433/",
        "http://0x7f.1/",
        "http://127.1/",
        "http://0177.0.0.1/",
        "http://100.64.0.1/",
        "http://169.254.169.254.nip.io/latest/meta-data/",
        "http://169.254.169.254/",
        "http://[::ffff:127.0.0.1]/",
        "http://[::1]/",
        "http://0/",
        "http://10.0.0.1/",
        "http://localhost/",
        "http://printer.local/",
        "http://sneaky.example/a.jpg",
        "http://mapped.example/a.jpg",
        "http://999.1.1.1/",
        "ftp://example.com/a.jpg",
    ],
)
def test_internal_addresses_are_refused(url):
    assert not fetch_mod.safe_url(url)


@pytest.mark.parametrize("url", ["https://upload.wikimedia.org/a.jpg", "https://cafe.be/x.png", "http://93.184.216.34/a.jpg"])
def test_public_addresses_pass(url):
    assert fetch_mod.safe_url(url)


def test_numeric_hosts_read_like_inet_aton():
    assert str(fetch_mod.numeric_ipv4("2130706433")) == "127.0.0.1"
    assert str(fetch_mod.numeric_ipv4("0x7f.1")) == "127.0.0.1"
    assert str(fetch_mod.numeric_ipv4("127.1")) == "127.0.0.1"
    assert fetch_mod.numeric_ipv4("example.com") is None


def _serve(routes):
    seen = []

    def handler(request):
        seen.append(str(request.url))
        return routes[str(request.url)]

    fetch_mod.HTTP_FACTORY = lambda: httpx.Client(transport=httpx.MockTransport(handler))
    return seen


def test_a_redirect_to_an_internal_address_is_refused(tmp_path):
    seen = _serve({"https://photos.example/a.jpg": httpx.Response(302, headers={"location": "http://169.254.169.254/latest/meta-data/"})})
    with pytest.raises(JobError) as e:
        fetch_mod.fetch("https://photos.example/a.jpg", tmp_path / "a.jpg", retry_wait=0)
    assert e.value.code == "bad_link"
    assert seen == ["https://photos.example/a.jpg"]  # the internal address was never asked


def test_a_public_redirect_is_followed_and_checked(tmp_path):
    seen = _serve({
        "https://photos.example/a.jpg": httpx.Response(301, headers={"location": "/b.jpg"}),
        "https://photos.example/b.jpg": httpx.Response(200, content=b"img"),
    })
    out = fetch_mod.fetch("https://photos.example/a.jpg", tmp_path / "a.jpg", retry_wait=0)
    assert out.read_bytes() == b"img"
    assert seen == ["https://photos.example/a.jpg", "https://photos.example/b.jpg"]


def test_more_than_five_redirects_stop(tmp_path, monkeypatch):
    monkeypatch.setattr(fetch_mod.time, "sleep", lambda s: None)
    routes = {f"https://photos.example/{i}": httpx.Response(302, headers={"location": f"/{i + 1}"}) for i in range(10)}
    seen = _serve(routes)
    with pytest.raises(JobError) as e:
        fetch_mod.fetch("https://photos.example/0", tmp_path / "a.jpg", retry_wait=0)
    assert e.value.code == "download_failed"
    assert len(seen) == 6


def test_connections_go_only_to_the_checked_address():
    backend = fetch_mod._PinnedBackend()  # noqa: SLF001
    with pytest.raises(Exception) as e:
        backend.connect_tcp("not-checked.example", 443, timeout=1)
    assert "not checked" in str(e.value)
    client, pinned = fetch_mod._client()  # noqa: SLF001
    with client:
        assert pinned is not None and client._transport._pool._network_backend is pinned  # noqa: SLF001
        assert client.follow_redirects is False
