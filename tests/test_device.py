"""Connection ownership and recovery without a physical TV."""

import os
import subprocess
import sys
from pathlib import Path

import pytest

from blankdeck import device
from blankdeck.device import DeviceSession, DeviceSessionError


@pytest.fixture
def rig(tmp_path, monkeypatch):
    class Client:
        def __init__(self, host, **kwargs):
            pass

        def connect(self):
            return self

        def close(self):
            pass

    monkeypatch.setattr(device, "Sdb", Client)
    return DeviceSession("127.0.0.1", lock_dir=tmp_path)


def test_process_lock_prevents_a_second_cli_owner(rig, tmp_path):
    session = rig
    program = (
        "from blankdeck.device import DeviceSession, DeviceSessionError\n"
        f"session = DeviceSession('127.0.0.1', lock_dir={str(tmp_path)!r})\n"
        "try:\n session.connect()\n"
        "except DeviceSessionError:\n raise SystemExit(23)\n"
    )
    with session:
        result = subprocess.run(
            [sys.executable, "-c", program],
            env={**os.environ, "PYTHONPATH": str(Path(device.__file__).parents[1])},
            capture_output=True,
            timeout=10,
        )
    assert result.returncode == 23, result.stderr.decode()


def test_session_connects_and_releases_a_real_protocol_connection(fake_tv, tmp_path):
    tv = fake_tv({"0 getduid": "TEST-DUID\n"})
    with DeviceSession("127.0.0.1", port=tv.port, lock_dir=tmp_path).connect() as session:
        assert session.duid() == "TEST-DUID"
        with pytest.raises(DeviceSessionError, match="Another BlankDeck"):
            DeviceSession("127.0.0.1", port=tv.port, lock_dir=tmp_path).connect()


def test_failed_initial_connect_closes_client_and_releases_lock(tmp_path, monkeypatch):
    class Broken:
        closed = False

        def __init__(self, *args, **kwargs):
            pass

        def connect(self):
            raise KeyboardInterrupt()

        def close(self):
            Broken.closed = True

    monkeypatch.setattr(device, "Sdb", Broken)
    session = DeviceSession("127.0.0.1", lock_dir=tmp_path)
    with pytest.raises(KeyboardInterrupt):
        session.connect()
    assert Broken.closed
    assert session._lock_file is None
