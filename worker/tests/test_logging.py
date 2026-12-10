import logging

from studio_worker.common.log import RedactKeysFilter, redact


def test_redacts_things_that_look_like_keys():
    samples = [
        "Authorization: Bearer abcdefghijklmnopqrstuvwxyz",
        "key sk-ant-api03-AbCdEfGhIjKlMnOp",
        "https://x.supabase.co/storage/v1/object/upload/sign/a.txt?token=eyJhbGciOiJIUzI1NiJ9.eyJ1cmwiOiJ4In0.sig",
        '{"sealed_keys": "AAECAwQFBgcICQoLyakCSqk4wnedBCK4"}',
        "shared " + "0123456789abcdef" * 4,
        "xi-api-key: 1234567890abcdef1234",
    ]
    for s in samples:
        out = redact(s)
        assert "[hidden]" in out, s
    assert "abcdefghijklmnopqrstuvwxyz" not in redact(samples[0])
    assert "0123456789abcdef0123" not in redact(samples[4])


def test_keeps_plain_job_lines():
    line = "job 11111111-2222-4333-8444-555555555555 type system.ping done in 2.1 s"
    assert redact(line) == line


def test_filter_rewrites_records_and_drops_tracebacks():
    f = RedactKeysFilter()
    rec = logging.LogRecord("x", logging.INFO, __file__, 1, "token %s", ("sk-live-abcdefghijklmnop",), None)
    try:
        raise ValueError("body had sk-live-abcdefghijklmnop")
    except ValueError:
        import sys

        rec.exc_info = sys.exc_info()
    assert f.filter(rec)
    assert "abcdefghijklmnop" not in rec.getMessage()
    assert rec.exc_info is None and "ValueError" in rec.getMessage()
