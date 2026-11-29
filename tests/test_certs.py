import json
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import pytest

from blankdeck import certs


def test_samsung_sign_in_rejects_an_unrelated_callback_and_accepts_the_matching_state(monkeypatch):
    monkeypatch.setattr(certs, "CALLBACK_PORT", 0)
    expected = {"access_token": "private-token", "userId": "account-id", "inputEmailID": "demo@example.com"}
    futures = []
    with ThreadPoolExecutor(max_workers=1) as browser:

        def callback(url):
            params = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            assert len(params["state"][0]) >= 32
            redirect = params["redirect_uri"][0]

            def send():
                invalid = urllib.parse.urlencode(
                    {"state": "unrelated", "code": json.dumps(expected)}
                ).encode()
                with pytest.raises(urllib.error.HTTPError) as rejected:
                    urllib.request.urlopen(redirect, data=invalid, timeout=3)
                with rejected.value as response:
                    assert response.code == 400
                valid = urllib.parse.urlencode(
                    {"state": params["state"][0], "code": json.dumps(expected)}
                ).encode()
                with urllib.request.urlopen(redirect, data=valid, timeout=3) as response:
                    assert response.status == 200

            futures.append(browser.submit(send))
            return True

        monkeypatch.setattr(certs.webbrowser, "open", callback)
        assert certs.samsung_login(timeout=3) == expected
        futures[0].result(timeout=3)


def test_samsung_sign_in_timeout_closes_the_listener(monkeypatch):
    monkeypatch.setattr(certs, "CALLBACK_PORT", 0)
    monkeypatch.setattr(certs.webbrowser, "open", lambda _: True)
    with pytest.raises(SystemExit, match="did not complete"):
        certs.samsung_login(timeout=0)


def test_certificate_files_are_private_from_the_moment_they_exist(monkeypatch, tmp_path):
    modes = {}

    def fake_serialize(*args):
        folder = tmp_path / "profile"
        modes.setdefault("folder", folder.stat().st_mode & 0o777)
        return b"p12"

    monkeypatch.setattr(certs, "_post", lambda *args: b"reply")
    monkeypatch.setattr(certs, "_load_cert", lambda data: None)
    monkeypatch.setattr(certs.pkcs12, "serialize_key_and_certificates", fake_serialize)
    monkeypatch.setattr(certs.os, "chmod", lambda *args: None)
    previous = certs.os.umask(0)
    try:
        certs.create_profile("TESTDUID", str(tmp_path / "profile"), {"access_token": "t", "userId": "u"})
    finally:
        certs.os.umask(previous)
    assert modes["folder"] == 0o700
    assert sorted((f.name, f.stat().st_mode & 0o777) for f in (tmp_path / "profile").iterdir()) == [
        ("author.p12", 0o600),
        ("device-profile.xml", 0o600),
        ("distributor.p12", 0o600),
        ("password.txt", 0o600),
    ]
