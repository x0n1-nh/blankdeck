import argparse
import zipfile
from pathlib import Path
from types import SimpleNamespace

import pytest

from blankdeck import __version__, cli, signer
from blankdeck.sdb import SdbError
from tv_apps import tv_list

APP = "BlankDeck1.Home"
VERSION = "2.2.0"
CONFIG = (
    '<widget xmlns="http://www.w3.org/ns/widgets" '
    f'xmlns:tizen="http://tizen.org/ns/widgets" version="{VERSION}">'
    f'<tizen:application id="{APP}" package="BlankDeck1"/></widget>'
)
COMPLETED = (
    f"install {APP}\npackage_path /home/owner/share/tmp/sdk_tools/BlankDeck1.wgt\n"
    f"app_id[{APP}] install start\napp_id[{APP}] installing[100]\n"
    f"app_id[{APP}] install completed\nspend time for wascmd is [3608]ms\n"
)


def install_args(src):
    return argparse.Namespace(tv="tv", src=str(src))


def make_wgt(path):
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("config.xml", CONFIG)
        archive.writestr("index.html", "<html></html>")
    return path


@pytest.fixture
def installation(tmp_path, monkeypatch):
    events = []
    signed_paths = []
    state = tmp_path / "state"
    cdir = state / "certs" / "test-duid"
    cdir.mkdir(parents=True)
    (cdir / "distributor.p12").write_bytes(b"certificate")
    (cdir / "device-profile.xml").write_bytes(b"profile")
    monkeypatch.setattr(cli, "STATE_DIR", str(state))

    class TV:
        output = COMPLETED
        applist_output = f"app_id={APP} app_version={VERSION}"
        before_update = tv_list(f"app_id={APP} app_version={VERSION}")
        closed = False

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            self.closed = True

        def duid(self):
            return "test-duid"

        def capability(self):
            return {"sdk_toolpath": "/tv/sdk_tools"}

        def push(self, data, destination):
            assert (data, destination) == (b"profile", "/tv/sdk_tools/device-profile.xml")
            events.append("push-profile")

        def install(self, app_id, data, tool_path):
            assert (app_id, data, tool_path) == (APP, b"signed-widget", "/tv/sdk_tools")
            events.append("install")
            return self.output

        def applist(self):
            events.append("applist")
            if "install" not in events:
                return self.before_update
            return self.applist_output

    tv = TV()

    def connect(host):
        assert host == "tv"
        events.append("connect")
        return tv

    def sign(src, destination, cert_dir):
        assert Path(cert_dir) == cdir
        assert cli.app_metadata_of(src) == (APP, VERSION)
        events.append("sign")
        Path(destination).write_bytes(b"signed-widget")
        signed_paths.append(Path(destination))

    monkeypatch.setattr(cli, "require_sdb", connect)
    monkeypatch.setattr(signer, "sign_wgt", sign)
    return SimpleNamespace(
        tv=tv,
        events=events,
        signed_paths=signed_paths,
        cdir=cdir,
        tmp_path=tmp_path,
        package=make_wgt(tmp_path / "local.wgt"),
    )


@pytest.mark.parametrize("source", ["./launcher", "app.wgt"])
def test_explicit_local_sources_are_signed_and_installed(installation, monkeypatch, source):
    monkeypatch.chdir(installation.tmp_path)
    if source == "./launcher":
        Path("launcher").mkdir()
        Path("launcher/config.xml").write_text(CONFIG)
    else:
        make_wgt(Path(source))
    cli.cmd_install(install_args(source))
    assert installation.events == ["connect", "applist", "sign", "push-profile", "install", "applist"]
    assert installation.tv.closed


@pytest.mark.parametrize("source", ["missing.wgt", "not-a-widget.txt", "bad.wgt", "bad-config"])
def test_invalid_sources_fail_before_connecting(installation, monkeypatch, source):
    monkeypatch.chdir(installation.tmp_path)
    Path("not-a-widget.txt").write_text(CONFIG)
    Path("bad.wgt").write_bytes(b"not a zip archive")
    Path("bad-config").mkdir()
    Path("bad-config/config.xml").write_text("<broken>")
    with pytest.raises(SystemExit, match="Install failed"):
        cli.cmd_install(install_args(source))
    assert not installation.events


def test_bad_app_id_is_rejected_before_connecting(installation):
    source = installation.tmp_path / "launcher"
    source.mkdir()
    (source / "config.xml").write_text(CONFIG.replace(APP, "invalid;command"))
    with pytest.raises(SystemExit, match="no valid"):
        cli.cmd_install(install_args(str(source)))
    assert not installation.events


def test_missing_certificates_close_the_connection(installation):
    (installation.cdir / "distributor.p12").unlink()
    with pytest.raises(SystemExit, match="No certificates"):
        cli.cmd_install(install_args(installation.package))
    assert installation.events == ["connect"]
    assert installation.tv.closed


@pytest.mark.parametrize("stage", ["sign", "install"])
def test_signing_and_tv_errors_close_the_connection_and_remove_temporary_files(
    installation, monkeypatch, stage
):
    def fail(*args):
        raise SdbError("test failure") if stage == "install" else ValueError("test failure")

    target = signer if stage == "sign" else installation.tv
    monkeypatch.setattr(target, "sign_wgt" if stage == "sign" else "install", fail)
    with pytest.raises(SystemExit, match="test failure"):
        cli.cmd_install(install_args(installation.package))
    assert installation.tv.closed
    assert all(not path.parent.exists() for path in installation.signed_paths)
    # Only the check before installing read the list; nothing was verified as installed.
    assert installation.events.count("applist") == 1


@pytest.mark.parametrize(
    ("output", "applist", "reason"),
    [
        (f"app_id[{APP}] install failed", f"app_id={APP} app_version={VERSION}", "installation error"),
        ("Error: invalid signature", APP, "installation error"),
        (COMPLETED, f"app_id={APP} app_version=2.1.0", "expected 2.2.0"),
        (COMPLETED, "BlankDeck1.Watcher", "does not list"),
        (f"app_id[{APP}] installing[100]", APP, "did not confirm"),
        ("", APP, "did not confirm"),
    ],
)
def test_install_verification_rejects_failed_or_unverified_update(installation, output, applist, reason):
    installation.tv.output = output
    installation.tv.applist_output = applist
    with pytest.raises(SystemExit, match=reason):
        cli.cmd_install(install_args(installation.package))
    assert installation.tv.closed
    assert not installation.signed_paths[0].parent.exists()


def test_completed_install_without_reported_version_is_explicitly_unverified(installation, capsys):
    installation.tv.applist_output = APP
    cli.cmd_install(install_args(installation.package))
    assert f"TV confirmed installation: {APP}. Installed version is unverified." in capsys.readouterr().out


@pytest.mark.parametrize("app_id", ["abcdefghij.Error", "abcdefghij.Failed"])
@pytest.mark.parametrize("reported_version", [False, True])
def test_app_ids_and_paths_do_not_count_as_install_errors(app_id, reported_version, capsys):
    output = COMPLETED.replace(APP, app_id).replace("BlankDeck1.wgt", "failed/Error.wgt")
    applist = f"app_id={app_id} app_version={VERSION}" if reported_version else app_id
    cli.verify_install(app_id, VERSION, output, applist)
    assert app_id in capsys.readouterr().out


@pytest.mark.parametrize(
    "failure", ["app_id[abcdefghij.Error] install failed", "Error: invalid signature", "access denied"]
)
def test_install_status_errors_override_a_matching_version(failure):
    app_id = "abcdefghij.Error"
    output = COMPLETED.replace(APP, app_id) + failure
    with pytest.raises(ValueError, match="installation error"):
        cli.verify_install(app_id, VERSION, output, f"app_id={app_id} app_version={VERSION}")


def test_global_version_exits_without_tv_access(monkeypatch, capsys):
    monkeypatch.setattr("sys.argv", ["blankdeck", "--version"])
    with pytest.raises(SystemExit) as exc:
        cli.main()
    assert exc.value.code == 0
    assert capsys.readouterr().out.strip() == f"blankdeck {__version__}"


@pytest.mark.parametrize(
    ("installing", "present"), [("BlankDeck1", "DclHome001"), ("DclHome001", "BlankDeck1")]
)
def test_a_second_launcher_package_is_never_installed(installation, installing, present):
    """Both directions: moving to the new identity and rolling back to the old one."""
    source = installation.tmp_path / "other"
    source.mkdir()
    (source / "config.xml").write_text(CONFIG.replace("BlankDeck1", installing))
    installation.tv.before_update = tv_list(f"app_id={present}.Home app_title=Launcher")
    with pytest.raises(SystemExit, match=rf"{present}.*delete it on the TV"):
        cli.cmd_install(install_args(source))
    assert installation.events == ["connect", "applist"]
    assert not installation.signed_paths


def test_an_unreadable_app_list_stops_a_launcher_install(installation):
    installation.tv.before_update = ""
    with pytest.raises(SystemExit, match="not safe to continue"):
        cli.cmd_install(install_args(installation.package))
    assert installation.events == ["connect", "applist"]


@pytest.mark.parametrize(
    "listing",
    [
        # The package field need not match the app ID's prefix: either one names the other launcher.
        "".join(
            ["-" * 93, "\n"]
            + [
                f"--------------{key:<36}={value}-------------\n"
                for key, value in (
                    ("app_id", "DclHome001.Home"),
                    ("app_tizen_id", "DclHome001.Home"),
                    ("app_package_name", "Other00001"),
                )
            ]
        ),
        # A one-word error reply is not an app list.
        "closed",
        # Nor is a list cut short: a few entries and no sign of the other launcher.
        "\n".join(f"app_id=org.tizen.system{n:02d} app_title=System" for n in range(9)),
    ],
)
def test_the_second_launcher_check_does_not_pass_on_odd_replies(installation, listing):
    if listing.startswith("-"):
        assert cli.catalog.parse_applist(listing)[0]["pkgid"] == "Other00001"
    installation.tv.before_update = listing
    with pytest.raises(SystemExit, match=r"uninstall|delete it on the TV|not safe to continue"):
        cli.cmd_install(install_args(installation.package))
    assert installation.events == ["connect", "applist"]
