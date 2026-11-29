"""Uninstalling apps without a physical TV: the TV expects app IDs, not package IDs."""

import pytest

from blankdeck import cli, releases

LAUNCHER = f"app_id={releases.APP_ID} app_title=BlankDeck"
OTHER = "app_id=Abcdefghij.Player app_title=Player"


@pytest.fixture
def tv(monkeypatch, tmp_path):
    class TV:
        def __init__(self):
            self.installed = [LAUNCHER, OTHER]
            self.removed = []

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            pass

        def close(self):
            pass

        def applist(self):
            return "\n".join(self.installed)

        def uninstall(self, app_id):
            self.removed.append(app_id)
            self.installed = [line for line in self.installed if f"app_id={app_id} " not in line]
            return f"app_id[{app_id}] uninstall completed"

    fake = TV()

    monkeypatch.setattr(cli, "require_sdb", lambda host: fake)
    monkeypatch.setattr(cli, "snapshot", lambda host, text: "snapshot.txt")
    monkeypatch.setattr(cli, "STATE_DIR", tmp_path)
    return fake


def run(monkeypatch, *arguments):
    monkeypatch.setattr("sys.argv", ["blankdeck", "--tv", "tv", *arguments])
    cli.main()


def test_uninstall_reports_missing_apps_and_refusals(monkeypatch, tv):
    with pytest.raises(SystemExit, match="not installed"):
        run(monkeypatch, "uninstall", "Missing.App", "--yes")
    tv.uninstall = lambda app_id: "was get app info failed"
    with pytest.raises(SystemExit, match=r"still installed\. TV said: was get app info failed"):
        run(monkeypatch, "uninstall", "Abcdefghij.Player", "--yes")


def test_uninstall_rejects_unsafe_ids(monkeypatch, tv):
    with pytest.raises(SystemExit, match="application ID"):
        run(monkeypatch, "uninstall", "bad;id", "--yes")


def test_debloat_removes_packages_by_app_id(monkeypatch, tv):
    run(monkeypatch, "debloat", "--remove", "Abcdefghij", "--yes")
    assert tv.removed == ["Abcdefghij.Player"]


def test_debloat_asks_before_removing_typed_numbers_even_with_yes(monkeypatch, tv):
    answers = iter(["1", "n"])
    monkeypatch.setattr("builtins.input", lambda prompt: next(answers))
    run(monkeypatch, "debloat", "--yes")
    assert tv.removed == [] and next(answers, None) is None


def test_uninstall_other_apps_asks_first(monkeypatch, tv):
    prompts = []
    monkeypatch.setattr("builtins.input", lambda prompt: prompts.append(prompt) or "n")
    run(monkeypatch, "uninstall", "Abcdefghij.Player")
    assert prompts and tv.removed == []
    run(monkeypatch, "uninstall", "Abcdefghij.Player", "--yes")
    assert tv.removed == ["Abcdefghij.Player"]


def test_uninstall_refuses_an_app_that_belongs_to_a_launcher_package(monkeypatch, tv):
    tv.installed.append("app_id=Other00001.Home app_title=Renamed")
    monkeypatch.setattr(
        cli.catalog,
        "parse_applist",
        lambda text: [{"appid": "Other00001.Home", "pkgid": "DclHome001", "name": "Renamed"}],
    )
    with pytest.raises(SystemExit, match="never removes a launcher"):
        run(monkeypatch, "uninstall", "Other00001.Home", "--yes")
    assert tv.removed == []


@pytest.mark.parametrize("package", ["BlankDeck1", "DclHome001"])
def test_debloat_never_removes_a_launcher(monkeypatch, tv, package):
    tv.installed.append(f"app_id={package}.Home app_title=Launcher")
    try:
        run(monkeypatch, "debloat", "--remove", package, "--yes")
    except SystemExit:
        pass
    assert tv.removed == []
