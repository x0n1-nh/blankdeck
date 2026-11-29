"""Early returns and errors release the CLI's device session."""

import argparse
import json
from contextlib import contextmanager

import pytest

from blankdeck import cli


def test_apps_json_lists_individual_apps_without_a_snapshot(monkeypatch, capsys):
    class TV:
        def applist(self):
            return "BlankDeck1.Home\tBlankDeck\norg.tizen.netflix-app\tNetflix\n"

    @contextmanager
    def session(host):
        assert host == "tv"
        yield TV()

    monkeypatch.setattr(cli, "require_sdb", session)
    monkeypatch.setattr(cli, "snapshot", lambda *args: pytest.fail("JSON app listing wrote a snapshot"))
    monkeypatch.setattr("sys.argv", ["blankdeck", "--tv", "tv", "apps", "--json"])
    cli.main()
    assert json.loads(capsys.readouterr().out) == {
        "apps": [
            {"app_id": "BlankDeck1.Home", "name": "BlankDeck"},
            {"app_id": "org.tizen.netflix-app", "name": "Netflix"},
        ],
    }


@pytest.mark.parametrize("duid", ["/tmp/elsewhere", "../../x", "a/b", ".", "", "x" * 65])
def test_a_device_id_cannot_choose_the_certificate_folder(duid):
    with pytest.raises(SystemExit):
        cli.cert_dir_for(duid)


@pytest.mark.parametrize("answer", ["", "invalid", "0", "-1", "99"])
def test_debloat_cancel_or_invalid_input_releases_session(monkeypatch, answer):
    events = []

    class TV:
        def applist(self):
            return ""

    @contextmanager
    def session(host):
        events.append("open")
        try:
            yield TV()
        finally:
            events.append("close")

    monkeypatch.setattr(cli, "require_sdb", session)
    monkeypatch.setattr(cli, "snapshot", lambda *args: "snapshot")
    monkeypatch.setattr("builtins.input", lambda *args: answer)
    args = argparse.Namespace(tv="tv", remove=None, yes=False)
    if answer:
        with pytest.raises(ValueError):
            cli.cmd_debloat(args)
    else:
        cli.cmd_debloat(args)
    assert events == ["open", "close"]
