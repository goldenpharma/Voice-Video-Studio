import json

import pytest

from studio_worker.common.protocol import derive_keys, seal, sign, signed_headers, unseal, verify


def test_same_keys_as_web(vectors):
    k = derive_keys(vectors["secret"])
    assert k.sign.hex() == vectors["k_sign_hex"]
    assert k.seal.hex() == vectors["k_seal_hex"]
    assert derive_keys("  " + vectors["secret"] + "\n").sign.hex() == vectors["k_sign_hex"]


def test_same_signatures_as_web(vectors):
    k = derive_keys(vectors["secret"])
    for v in vectors["signatures"]:
        assert sign(k.sign, v["timestamp"], v["body"]) == v["signature"]


def test_verify_refuses_wrong_missing_and_old(vectors):
    k = derive_keys(vectors["secret"])
    v = vectors["signatures"][0]
    now = int(v["timestamp"])
    assert verify(k.sign, v["timestamp"], v["signature"], v["body"], now) is None
    assert verify(k.sign, v["timestamp"], v["signature"], v["body"] + " ", now) == "bad_signature"
    assert verify(derive_keys("other").sign, v["timestamp"], v["signature"], v["body"], now) == "bad_signature"
    assert verify(k.sign, None, v["signature"], v["body"], now) == "missing"
    assert verify(k.sign, v["timestamp"], v["signature"], v["body"], now + 301) == "old_timestamp"
    assert verify(k.sign, v["timestamp"], v["signature"], v["body"], now + 300) is None


def test_same_sealed_keys_as_web(vectors):
    k = derive_keys(vectors["secret"])
    s = vectors["seal"]
    payload = json.loads(s["plaintext"])
    assert seal(k.seal, s["job_id"], payload, bytes.fromhex(s["iv_hex"])) == s["sealed"]
    assert unseal(k.seal, s["job_id"], s["sealed"]) == payload
    with pytest.raises(ValueError):
        unseal(k.seal, "another-job", s["sealed"])
    with pytest.raises(ValueError):
        unseal(derive_keys("wrong").seal, s["job_id"], s["sealed"])
    assert unseal(k.seal, s["job_id"], None) == {}


def test_signed_headers_verify(vectors):
    k = derive_keys(vectors["secret"])
    h = signed_headers(k.sign, '{"a":1}', now=1765300000)
    assert verify(k.sign, h["X-Studio-Timestamp"], h["X-Studio-Signature"], '{"a":1}', now=1765300010) is None
