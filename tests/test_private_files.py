"""CLI state is private to the user."""

import json
import os
import stat
from pathlib import Path
from types import SimpleNamespace

import pytest
import websocket

from blankdeck import cli, device, diagnostics, private_files, remote

pytestmark = pytest.mark.skipif(os.name == "nt", reason="POSIX permission bits")


def mode(path):
    return stat.S_IMODE(os.stat(path).st_mode)


class FakeConnection:
    def recv(self):
        return json.dumps({"event": "ms.channel.connect", "data": {"token": "t"}})

    def close(self):
        pass


@pytest.fixture
def config(tmp_path, monkeypatch):
    folder = tmp_path / "config"
    monkeypatch.setattr(remote, "CONFIG_DIR", str(folder))
    monkeypatch.setattr(cli, "STATE_DIR", str(folder))
    monkeypatch.setattr(websocket, "create_connection", lambda *args, **kwargs: FakeConnection())
    # A common default umask, so that a file created without an explicit mode would be readable by others.
    previous = os.umask(0o022)
    yield folder
    os.umask(previous)


def test_pairing_stores_the_token_privately(config):
    remote.Remote("tv").connect()
    assert (config / "tv.token").read_text() == "t"
    assert mode(config / "tv.token") == 0o600
    assert mode(config) == 0o700


def test_an_existing_loose_token_and_folder_are_corrected(config):
    config.mkdir(mode=0o755)
    os.chmod(config, 0o755)
    token = config / "tv.token"
    token.write_text("t")
    os.chmod(token, 0o644)
    remote.Remote("tv").connect()
    assert mode(token) == 0o600
    assert mode(config) == 0o700


def test_app_list_snapshots_are_private(config):
    path = cli.snapshot("tv", "apps")
    assert Path(path).read_text() == "apps"
    assert mode(path) == 0o600
    assert mode(config) == 0o700


def test_session_locks_are_private(config, monkeypatch):
    class Client:
        def __init__(self, *args, **kwargs):
            pass

        def connect(self):
            return self

        def close(self):
            pass

    monkeypatch.setattr(device, "Sdb", Client)
    with device.DeviceSession("127.0.0.1").connect():
        locks = list((config / "sessions").iterdir())
        assert len(locks) == 1
        assert mode(config / "sessions") == 0o700
        assert mode(config) == 0o700
        assert mode(locks[0]) == 0o600


def test_log_folder_is_private(config, monkeypatch):
    monkeypatch.delenv("BLANKDECK_LOG_DIR", raising=False)
    monkeypatch.setattr(diagnostics.subprocess, "Popen", lambda *args, **kwargs: None)
    monkeypatch.setattr(diagnostics.sys, "platform", "linux")
    logs = config / "logs"
    logs.mkdir(parents=True, mode=0o755)
    os.chmod(logs, 0o755)
    diagnostics.open_logs(str(config))
    assert mode(logs) == 0o700


def test_first_command_makes_the_config_folder_private(config, monkeypatch):
    monkeypatch.delenv(diagnostics.LOG_DIR_VARIABLE, raising=False)
    session = diagnostics.LogSession(str(config), SimpleNamespace(cmd="status"))
    session.stream.close()
    assert mode(config) == 0o700
    assert mode(config / "logs") == 0o700


def test_a_chosen_log_folder_keeps_its_mode(config, monkeypatch, tmp_path):
    chosen = tmp_path / "chosen"
    chosen.mkdir(mode=0o755)
    os.chmod(chosen, 0o755)
    monkeypatch.setenv(diagnostics.LOG_DIR_VARIABLE, str(chosen))
    monkeypatch.setattr(diagnostics.subprocess, "Popen", lambda *args, **kwargs: None)
    monkeypatch.setattr(diagnostics.sys, "platform", "linux")
    diagnostics.open_logs(str(config))
    assert mode(chosen) == 0o755


def test_private_text_replaces_a_loose_file(tmp_path):
    path = tmp_path / "state.txt"
    path.write_text("old value")
    os.chmod(path, 0o644)
    private_files.write_private_text(path, "new")
    assert path.read_text() == "new"
    assert mode(path) == 0o600
