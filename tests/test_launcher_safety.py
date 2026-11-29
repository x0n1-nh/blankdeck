"""Safe removal, rollback, preflight and target choice, without a TV."""

import argparse
import zipfile

import pytest

from blankdeck import cli, launchers, preflight, releases, signer
from blankdeck.sdb import SdbError
from tv_apps import tv_list

OURS = "app_id=BlankDeck1.Home app_title=BlankDeck"
LEGACY = "app_id=DclHome001.Home app_title=AeroTizen"
OTHER = "app_id=Abcdefghij.Player app_title=Player"
Q65B = {"modelName": "QE55Q65BAUXZT", "developerMode": "1"}


class TV:
    """Only these methods exist, so any other request to the TV fails the test."""

    def __init__(self, *lines):
        self.lines = list(lines)
        self.calls = []
        self.after_removal = None
        self.install_reply = None

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        pass

    def applist(self):
        self.calls.append(("applist",))
        done = {call[0] for call in self.calls}
        if self.after_removal is not None and "uninstall" in done and "install" not in done:
            if isinstance(self.after_removal, Exception):
                raise self.after_removal
            return self.after_removal
        return tv_list(*self.lines)

    def uninstall(self, app_id):
        self.calls.append(("uninstall", app_id))
        package = app_id.split(".")[0]
        self.lines = [line for line in self.lines if f"app_id={package}." not in line]
        return f"app_id[{app_id}] uninstall completed"

    def duid(self):
        return "test-duid"

    def capability(self):
        return {"sdk_toolpath": "/tv/sdk_tools", "platform_version": "6.5"}

    def push(self, data, destination):
        self.calls.append(("push",))

    def install(self, app_id, data, tool_path):
        self.calls.append(("install", app_id))
        if self.install_reply:
            return self.install_reply
        self.lines.append(f"app_id={app_id} app_version=3.15.2")
        return f"app_id[{app_id}] install completed"

    def changes(self):
        return [call for call in self.calls if call[0] in ("uninstall", "install", "push")]


@pytest.fixture
def connect(monkeypatch, tmp_path):
    certificates = tmp_path / "certs" / "test-duid"
    certificates.mkdir(parents=True)
    (certificates / "distributor.p12").write_bytes(b"certificate")
    (certificates / "device-profile.xml").write_bytes(b"profile")
    monkeypatch.setattr(cli, "STATE_DIR", str(tmp_path))
    monkeypatch.setattr(cli, "snapshot", lambda host, text: "snapshot.txt")

    def use(tv):
        monkeypatch.setattr(cli, "require_sdb", lambda host: tv)
        return tv

    return use


def answer(monkeypatch, *answers):
    replies = iter(answers)
    monkeypatch.setattr("builtins.input", lambda prompt: next(replies))


def remove():
    cli.cmd_remove_launcher(argparse.Namespace(tv="tv"))


def test_removal_sends_only_our_app_id_and_leaves_other_apps(monkeypatch, connect, capsys):
    tv = connect(TV(OURS, "app_id=BlankDeck1.Watcher app_title=Watcher", OTHER))
    answer(monkeypatch, "BlankDeck1")
    remove()
    assert tv.changes() == [("uninstall", releases.APP_ID)]
    output = capsys.readouterr().out
    assert "pictures, videos and custom icons" in output
    assert "Removed BlankDeck" in output


def test_removal_beside_the_earlier_launcher_removes_only_ours(monkeypatch, connect):
    tv = connect(TV(OURS, LEGACY))
    answer(monkeypatch, "BlankDeck1")
    remove()
    assert tv.changes() == [("uninstall", releases.APP_ID)]
    assert LEGACY in tv.lines


@pytest.mark.parametrize("reply", ["", "y", "yes", "DclHome001"])
def test_removal_needs_the_package_name_typed(monkeypatch, connect, reply):
    tv = connect(TV(OURS))
    answer(monkeypatch, reply)
    with pytest.raises(SystemExit, match="Nothing was removed"):
        remove()
    assert tv.changes() == []


def _block(app_id, package):
    fields = (("app_id", app_id), ("app_tizen_id", app_id), ("app_package_name", package))
    return "".join(["-" * 93, "\n"] + [f"--------------{k:<36}={v}-------------\n" for k, v in fields])


@pytest.mark.parametrize(
    ("apps", "reason"),
    [
        ([LEGACY], "is not installed"),
        ([OURS, OURS], "exactly one"),
        (["app_id=BlankDeck1.Watcher"], "exactly one"),
        ([], "is not installed"),
    ],
)
def test_removal_refuses_unless_our_app_is_listed_once(connect, monkeypatch, apps, reason):
    tv = connect(TV(*apps))
    monkeypatch.setattr("builtins.input", lambda prompt: pytest.fail("No question before the checks"))
    with pytest.raises(SystemExit, match=reason):
        remove()
    assert tv.changes() == []


@pytest.mark.parametrize(
    "record",
    [
        {"appid": "BlankDeck1.Home", "pkgid": "Other00001"},
        {"appid": "Other00001.Home", "pkgid": "BlankDeck1"},
    ],
)
def test_an_inconsistent_listing_of_our_package_is_refused(record):
    exact = {"appid": "BlankDeck1.Home", "pkgid": "BlankDeck1"}
    extra = [exact, record] if record["appid"] != exact["appid"] else [record]
    with pytest.raises(ValueError, match="inconsistently"):
        launchers.own_app_ids(extra)


def test_removal_refuses_an_unreadable_list(connect, monkeypatch):
    tv = connect(TV())
    tv.applist = lambda: "app_id=BlankDeck1.Home"
    with pytest.raises(SystemExit, match="not safe to continue"):
        remove()
    assert tv.changes() == []


@pytest.mark.parametrize(
    ("after", "reason"),
    [
        ("closed", "unverified"),
        (SdbError("connection lost"), "unverified"),
        ("\n".join(f"app_id=org.tizen.system{n:02d}" for n in range(11)), "Unexpected: other apps"),
        (tv_list(OURS, OTHER), "still installed"),
    ],
)
def test_removal_never_reports_success_it_cannot_verify(connect, monkeypatch, capsys, after, reason):
    tv = connect(TV(OURS, OTHER))
    tv.after_removal = after
    answer(monkeypatch, "BlankDeck1")
    with pytest.raises(SystemExit, match=reason):
        remove()
    assert "Removed BlankDeck" not in capsys.readouterr().out


def package(path, app_id, version="3.15.2"):
    config = (
        '<widget xmlns="http://www.w3.org/ns/widgets" xmlns:tizen="http://tizen.org/ns/widgets" '
        f'version="{version}"><tizen:application id="{app_id}" package="{app_id.split(".")[0]}"/></widget>'
    )
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("config.xml", config)
    return str(path)


def rollback(source):
    cli.cmd_rollback(argparse.Namespace(tv="tv", src=source))


@pytest.fixture
def signing(monkeypatch):
    def sign(src, destination, cert_dir):
        destination.write_bytes(b"signed")

    monkeypatch.setattr(signer, "sign_wgt", sign)


def test_rollback_signs_first_then_removes_then_installs(connect, signing, monkeypatch, tmp_path):
    tv = connect(TV(OURS, OTHER))
    signed = []
    real = cli.sign_package
    monkeypatch.setattr(cli, "sign_package", lambda *a: signed.append(list(tv.changes())) or real(*a))
    answer(monkeypatch, "BlankDeck1")
    rollback(package(tmp_path / "old.wgt", "DclHome001.Home"))
    assert signed == [[]], "signed before any change to the TV"
    assert tv.changes() == [("uninstall", releases.APP_ID), ("push",), ("install", "DclHome001.Home")]


def test_rollback_removes_nothing_when_signing_fails(connect, monkeypatch, tmp_path):
    tv = connect(TV(OURS))

    def fail(*args):
        raise ValueError("bad certificate")

    monkeypatch.setattr(signer, "sign_wgt", fail)
    with pytest.raises(SystemExit, match="bad certificate"):
        rollback(package(tmp_path / "old.wgt", "DclHome001.Home"))
    assert tv.changes() == []


@pytest.mark.parametrize("apps", [[LEGACY], [OURS, LEGACY], []])
def test_rollback_starts_only_from_our_launcher_alone(connect, signing, tmp_path, apps):
    tv = connect(TV(*apps))
    with pytest.raises(SystemExit, match="Nothing was changed"):
        rollback(package(tmp_path / "old.wgt", "DclHome001.Home"))
    assert tv.changes() == []


@pytest.mark.parametrize("app_id", ["Abcdefghij.Home", "DclHome001.Watcher"])
def test_rollback_accepts_launcher_packages_only(connect, tmp_path, app_id):
    connect(TV(OURS))
    with pytest.raises(SystemExit, match="launcher package"):
        rollback(package(tmp_path / "other.wgt", app_id))


def test_a_failed_rollback_install_says_how_to_finish(connect, signing, monkeypatch, tmp_path):
    tv = connect(TV(OURS))
    tv.install_reply = "app_id[DclHome001.Home] install failed"
    answer(monkeypatch, "BlankDeck1")
    with pytest.raises(SystemExit, match=r"removed but .* was not installed[\s\S]*blankdeck --tv tv install"):
        rollback(package(tmp_path / "old.wgt", "DclHome001.Home"))


@pytest.mark.parametrize(
    ("info", "tizen", "allow", "level"),
    [
        (Q65B, "6.5", False, preflight.PASS),
        (Q65B, "7.0", False, preflight.STOP),
        ({"modelName": "UE55U8092FUXXH"}, "6.5", False, preflight.STOP),
        ({}, "", False, preflight.STOP),
        ({}, "", True, preflight.WARN),
    ],
)
def test_only_the_tested_tv_passes_compatibility(info, tizen, allow, level):
    assert preflight.compatibility_check(info, {"platform_version": tizen}, allow)[0] == level


@pytest.mark.parametrize(
    ("found", "level"),
    [
        (set(), preflight.PASS),
        ({"BlankDeck1"}, preflight.PASS),
        ({"DclHome001"}, preflight.STOP),
        ({"BlankDeck1", "DclHome001"}, preflight.STOP),
    ],
)
def test_preflight_launcher_states(found, level):
    assert preflight.launcher_check(found, "BlankDeck1", "DclHome001")[0] == level


def test_preflight_does_not_connect_when_developer_mode_is_off(monkeypatch):
    monkeypatch.setattr(cli.remote, "info", lambda host: {"developerMode": "0"})
    monkeypatch.setattr(cli, "DeviceSession", lambda host: pytest.fail("No sdb connection"))
    assert not preflight.report(cli.preflight_results("tv", False))


@pytest.mark.parametrize(("apps", "passes"), [([OTHER], True), ([LEGACY], False)])
def test_preflight_is_read_only(connect, monkeypatch, apps, passes):
    tv = TV(*apps)
    tv.connect = lambda: tv
    monkeypatch.setattr(cli.remote, "info", lambda host: Q65B)
    monkeypatch.setattr(cli, "DeviceSession", lambda host: tv)
    assert preflight.report(cli.preflight_results("tv", False)) is passes
    assert tv.changes() == []


def test_setup_installs_nothing_when_preflight_stops(monkeypatch, tmp_path):
    monkeypatch.setattr(cli, "preflight_results", lambda host, allow: [(preflight.STOP, "x", "y")])
    monkeypatch.setattr(cli, "cmd_install", lambda args: pytest.fail("Must not install"))
    source = package(tmp_path / "new.wgt", "BlankDeck1.Home")
    with pytest.raises(SystemExit, match="Nothing was changed"):
        cli.cmd_setup(argparse.Namespace(tv="tv", src=source, allow_untested=False))


def test_two_found_tvs_are_never_chosen_for_the_user(monkeypatch):
    monkeypatch.setattr(cli.discover, "discover", lambda: [{"ip": "a"}, {"ip": "b"}])
    with pytest.raises(SystemExit, match="More than one"):
        cli.pick_tv(argparse.Namespace(tv=None))


def test_a_discovered_tv_is_confirmed_before_a_change(monkeypatch):
    monkeypatch.setattr(cli.discover, "discover", lambda: [{"ip": "a"}])
    answer(monkeypatch, "n")
    with pytest.raises(SystemExit, match="Nothing was changed"):
        cli.pick_target(argparse.Namespace(tv=None))


def test_rollback_removes_nothing_when_the_device_profile_is_missing(connect, signing, tmp_path):
    tv = connect(TV(OURS))
    (tmp_path / "certs" / "test-duid" / "device-profile.xml").unlink()
    with pytest.raises(SystemExit, match="device-profile"):
        rollback(package(tmp_path / "old.wgt", "DclHome001.Home"))
    assert tv.changes() == []


def test_rollback_says_how_to_finish_when_removal_cannot_be_verified(connect, signing, monkeypatch, tmp_path):
    tv = connect(TV(OURS))
    tv.after_removal = SdbError("connection lost")
    answer(monkeypatch, "BlankDeck1")
    with pytest.raises(
        SystemExit, match=r"stopped at removal[\s\S]*apps --json[\s\S]*blankdeck --tv tv install"
    ):
        rollback(package(tmp_path / "old.wgt", "DclHome001.Home"))
    assert tv.changes() == [("uninstall", releases.APP_ID)]


def test_uninstall_confirms_a_discovered_tv_before_connecting(monkeypatch):
    monkeypatch.setattr(cli.discover, "discover", lambda: [{"ip": "a"}])
    monkeypatch.setattr(cli, "require_sdb", lambda host: pytest.fail("No connection before the answer"))
    answer(monkeypatch, "n")
    with pytest.raises(SystemExit, match="Nothing was changed"):
        cli.cmd_uninstall(argparse.Namespace(tv=None, appid="Abcdefghij.Player", yes=True))
