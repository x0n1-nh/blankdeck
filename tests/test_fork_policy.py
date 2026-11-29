"""Excluded Home, root and release download code is gone, and the refusals that remain."""

import argparse
import ast
import importlib.util
from pathlib import Path
from xml.etree import ElementTree

import pytest

from blankdeck import cli, diagnostics

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / "cli/src/blankdeck"
TV = ["--tv", "192.0.2.10"]
LEFTOVERS = {"__pycache__", "node_modules", "target", "bin", "obj", "dist"}
REMOVED_MODULES = (
    "home",
    "home_control",
    "home_probe",
    "home_status",
    "root",
    "root_bridge",
    "root_control",
    "root_package",
    "root_state",
    "root_transfer",
    "buttons",
    "untethered_probe",
    "self_update",
    "sdk",
)


def test_excluded_code_is_not_in_the_tree():
    for folder in ("desktop", "cli/native", "cli/tools", "tools/tv-mirror"):
        # Ignored build leftovers may remain on a developer's disk; no source file may.
        left = [
            path for path in (ROOT / folder).rglob("*") if path.is_file() and not LEFTOVERS & set(path.parts)
        ]
        assert left == [], folder
    for name in REMOVED_MODULES:
        assert importlib.util.find_spec(f"blankdeck.{name}") is None, name


def test_nothing_imports_a_removed_module():
    found = []
    for path in [*PACKAGE.glob("*.py"), *(ROOT / "tools").glob("*.py"), *(ROOT / "tests").glob("*.py")]:
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.ImportFrom) and node.module == "blankdeck":
                names = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom) and (node.module or "").startswith("blankdeck."):
                names = [node.module.split(".")[1]]
            elif isinstance(node, ast.Import):
                names = [a.name.split(".")[1] for a in node.names if a.name.startswith("blankdeck.")]
            else:
                continue
            found.extend((path.name, name) for name in names if name in REMOVED_MODULES)
    assert found == []


def test_no_runtime_source_points_at_a_release_download():
    sources = [*PACKAGE.glob("*.py"), *(ROOT / "launcher/src").rglob("*.ts*")]
    for path in sources:
        text = path.read_text(encoding="utf-8")
        for needle in ("api.github.com", "releases/download", "appinstall tpk"):
            assert needle not in text, (path.name, needle)


def test_the_command_list():
    actions = cli.build_parser()._subparsers._group_actions
    assert set(actions[0].choices) == {
        "discover",
        "status",
        "apps",
        "debloat",
        "certs",
        "preflight",
        "setup",
        "install",
        "remove-launcher",
        "rollback",
        "uninstall",
        "key",
        "launch",
        "inspect",
        "logs",
    }


@pytest.fixture
def ran(monkeypatch):
    calls = []
    monkeypatch.setattr(diagnostics, "run_logged", lambda args, fn, state_dir: calls.append(args.cmd))
    return calls


@pytest.mark.parametrize(
    "argv",
    [
        ["home", "status"],
        [*TV, "root", "status"],
        ["buttons", "list"],
        ["update", "launcher"],
        ["update", "cli"],
        ["logs", "export", "--include-home"],
        [*TV, "install", "./launcher", "--version", "3.4.0"],
    ],
)
def test_removed_commands_and_options_do_not_parse(monkeypatch, ran, argv):
    monkeypatch.setattr("sys.argv", ["blankdeck", *argv])
    with pytest.raises(SystemExit) as stop:
        cli.main()
    assert stop.value.code == 2
    assert ran == []


@pytest.mark.parametrize(
    "argv",
    [
        ["uninstall", "launcher"],
        [*TV, "uninstall", "BlankDeck1.Home", "--yes"],
        [*TV, "uninstall", "BlankDeck1.Watcher", "--yes"],
        [*TV, "uninstall", "DclHome001.Home", "--yes"],
        [*TV, "uninstall", "DclHome001.Watcher", "--yes"],
        ["install", "launcher"],
    ],
)
def test_refused_requests_never_run(monkeypatch, ran, argv):
    monkeypatch.setattr("sys.argv", ["blankdeck", *argv])
    with pytest.raises(SystemExit) as stop:
        cli.main()
    assert str(stop.value.code).startswith("Blocked:")
    assert ran == []


def test_calling_uninstall_directly_cannot_skip_the_refusal(monkeypatch):
    monkeypatch.setattr(cli, "require_sdb", lambda host: pytest.fail("No TV contact"))
    with pytest.raises(SystemExit, match="Blocked:"):
        cli.cmd_uninstall(argparse.Namespace(tv="192.0.2.10", appid="BlankDeck1.Home", yes=True))


@pytest.mark.parametrize(
    "argv",
    [
        [*TV, "status"],
        [*TV, "apps"],
        [*TV, "install", "./launcher"],
        [*TV, "uninstall", "AbCdEf1234.App"],
        ["logs", "export"],
    ],
)
def test_ordinary_commands_still_run(monkeypatch, ran, argv):
    monkeypatch.setattr("sys.argv", ["blankdeck", *argv])
    cli.main()
    assert len(ran) == 1


def test_the_tool_and_the_package_agree_on_the_identity():
    from blankdeck import catalog, releases

    widget = ElementTree.parse(ROOT / "launcher/config.xml").getroot()
    application = widget.find("{http://tizen.org/ns/widgets}application")
    assert (application.get("id"), application.get("package")) == (releases.APP_ID, releases.PACKAGE_ID)
    # Debloating must never remove either launcher identity.
    for package in releases.LAUNCHER_PACKAGE_IDS:
        own = {"appid": f"{package}.Home", "pkgid": package, "name": "Launcher", "removable": True}
        assert catalog.classify(own) == "protected"
