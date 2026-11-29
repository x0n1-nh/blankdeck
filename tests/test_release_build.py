"""Verify release contents and version contracts before publishing assets."""

import hashlib
import importlib.util
import json
import os
import shutil
import sys
import zipfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("build_release", ROOT / "tools/build_release.py")
build = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(build)


@pytest.fixture
def launcher(tmp_path):
    root = tmp_path / "repo"
    app = root / "launcher"
    for folder in ("css", "js", "service", "assets/brand"):
        (app / folder).mkdir(parents=True)
    (app / "config.xml").write_text(
        '<widget xmlns="http://www.w3.org/ns/widgets" '
        'xmlns:tizen="http://tizen.org/ns/widgets" version="2.3.0">'
        '<tizen:application id="BlankDeck1.Home" package="BlankDeck1"/></widget>'
    )
    for filename in (
        "index.html",
        "icon.png",
        "assets/brand/logo-dark.svg",
        "css/style.css",
        "js/main.js",
        "service/index.js",
        "service/artmode.js",
        "service/home-mode.js",
        "service/home-store.js",
    ):
        (app / filename).write_bytes(f"contents: {filename}".encode())
    (app / "release.json").write_text('{"min_cli_version": "2.2.0"}')
    (app / "version.txt").write_text("2.3.0\n")
    for filename in (
        "CHANGELOG.md",
        "author-signature.xml",
        "signature1.xml",
        "js/main.js.map",
        "service/README.md",
        "css/.DS_Store",
    ):
        (app / filename).write_text("must not ship")
    runtime = root / "dist/launcher"
    shutil.copytree(app, runtime)
    (runtime / "index.html").write_text(
        '<link rel="stylesheet" href="js/launcher-ui.css">'
        '<div id="home-root"></div><div id="settings-root"></div><script src="js/launcher-ui.js"></script>'
    )
    (runtime / "js/launcher-ui.css").write_text(".home { display: grid; }")
    (runtime / "js/launcher-ui.js").write_text("compiled Home and Settings")
    (runtime / "licenses").mkdir()
    (runtime / "licenses/BlankDeck.txt").write_text("MIT License")
    (runtime / "licenses/i18next.txt").write_text("MIT License")
    (runtime / "licenses/preact.txt").write_text("MIT License")
    (runtime / "licenses/lucide-preact.txt").write_text("ISC License; inherited Feather MIT notice")
    (runtime / "src/settings").mkdir(parents=True)
    (runtime / "src/settings/index.tsx").write_text("must not ship")
    return root


def test_launcher_is_unsigned_deterministic_and_has_verified_manifest(launcher, tmp_path):
    first = build.build_launcher(launcher, tmp_path / "first", "launcher-v2.3.0")
    for source in (launcher / "dist/launcher").rglob("*"):
        os.utime(source, (1_800_000_000, 1_800_000_000))
    second = build.build_launcher(launcher, tmp_path / "second", "launcher-v2.3.0")
    assert first.read_bytes() == second.read_bytes()
    with zipfile.ZipFile(first) as archive:
        assert archive.namelist() == [
            "assets/brand/logo-dark.svg",
            "config.xml",
            "css/style.css",
            "icon.png",
            "index.html",
            "js/launcher-ui.css",
            "js/launcher-ui.js",
            "js/main.js",
            "licenses/BlankDeck.txt",
            "licenses/i18next.txt",
            "licenses/lucide-preact.txt",
            "licenses/preact.txt",
            "service/artmode.js",
            "service/home-mode.js",
            "service/home-store.js",
            "service/index.js",
        ]
        for name in archive.namelist():
            assert archive.read(name) == (launcher / "dist/launcher" / name).read_bytes()
    manifest = json.loads((first.parent / "launcher-release.json").read_text())
    assert manifest == {
        "schema_version": 1,
        "version": "2.3.0",
        "min_cli_version": "2.2.0",
        "app_id": "BlankDeck1.Home",
        "package_id": "BlankDeck1",
        "asset": "blankdeck-launcher-2.3.0.wgt",
        "sha256": hashlib.sha256(first.read_bytes()).hexdigest(),
    }
    for line in (first.parent / "SHA256SUMS").read_text().splitlines():
        digest, name = line.split("  ")
        assert hashlib.sha256((first.parent / name).read_bytes()).hexdigest() == digest


@pytest.mark.parametrize("tag", ["cli-v2.3.0", "launcher-v2.4.0", "launcher-v2.3.0-rc.1"])
def test_launcher_rejects_wrong_release_tag(launcher, tmp_path, tag):
    with pytest.raises(ValueError, match="does not match"):
        build.build_launcher(launcher, tmp_path / "dist", tag)
    assert not (tmp_path / "dist").exists()


def test_launcher_rejects_mismatched_versions(launcher, tmp_path):
    (launcher / "launcher/version.txt").write_text("2.2.0")
    with pytest.raises(ValueError, match=r"version\.txt"):
        build.build_launcher(launcher, tmp_path / "dist")


def test_launcher_requires_background_service(launcher, tmp_path):
    (launcher / "dist/launcher/service/index.js").unlink()
    with pytest.raises(ValueError, match="missing required runtime file"):
        build.build_launcher(launcher, tmp_path / "dist")


def test_launcher_ships_its_fonts_folder_with_each_family_license(launcher, tmp_path):
    fonts = launcher / "dist/launcher/fonts"
    (fonts / "sample/latin").mkdir(parents=True)
    (fonts / "sample/OFL.txt").write_text("SIL Open Font License")
    (fonts / "sample/latin/sample.woff2").write_bytes(b"font")
    package = build.build_launcher(launcher, tmp_path / "dist")
    with zipfile.ZipFile(package) as archive:
        shipped = {name for name in archive.namelist() if name.startswith("fonts/")}
    assert shipped == {"fonts/sample/OFL.txt", "fonts/sample/latin/sample.woff2"}


@pytest.mark.skipif(sys.platform == "win32", reason="Creating symlinks requires elevated Windows privileges")
def test_launcher_rejects_symlink_runtime_file(launcher, tmp_path):
    source = launcher / "dist/launcher/js/main.js"
    source.unlink()
    source.symlink_to(launcher / "launcher/release.json")
    with pytest.raises(ValueError, match="without symlinks"):
        build.build_launcher(launcher, tmp_path / "dist")


def test_launcher_requires_compiled_runtime(launcher, tmp_path):
    shutil.rmtree(launcher / "dist/launcher")
    with pytest.raises(ValueError, match="run npm ci and npm run build"):
        build.build_launcher(launcher, tmp_path / "assets")
    assert not (tmp_path / "assets").exists()


def test_launcher_rejects_stale_compiled_manifest(launcher, tmp_path):
    manifest = launcher / "dist/launcher/config.xml"
    manifest.write_text(manifest.read_text().replace('version="2.3.0"', 'version="2.2.0"'))
    with pytest.raises(ValueError, match="stale"):
        build.build_launcher(launcher, tmp_path / "assets")
    assert not (tmp_path / "assets").exists()


@pytest.mark.parametrize(
    "name",
    [
        "js/launcher-ui.css",
        "js/launcher-ui.js",
        "licenses/i18next.txt",
        "licenses/preact.txt",
        "licenses/lucide-preact.txt",
    ],
)
def test_launcher_requires_ui_runtime_and_licenses(launcher, tmp_path, name):
    (launcher / "dist/launcher" / name).unlink()
    with pytest.raises(ValueError, match=r"(?i)runtime file"):
        build.build_launcher(launcher, tmp_path / "assets")
    assert not (tmp_path / "assets").exists()


def test_launcher_rejects_legacy_settings_markup(launcher, tmp_path):
    (launcher / "dist/launcher/index.html").write_text('<div id="editor"></div>')
    with pytest.raises(ValueError, match="Preact Home mount"):
        build.build_launcher(launcher, tmp_path / "assets")
    assert not (tmp_path / "assets").exists()


@pytest.mark.parametrize(
    "name",
    [
        "clock-layouts.js",
        "continue-row.js",
        "home-screen.js",
        "settings-ui.js",
        "inputs-view.js",
        "status-view.js",
        "brands-view.js",
        "wave-background.js",
    ],
)
def test_launcher_rejects_legacy_renderer_assets(launcher, tmp_path, name):
    (launcher / "dist/launcher/js" / name).write_text("obsolete renderer")
    with pytest.raises(ValueError, match="contains legacy renderer"):
        build.build_launcher(launcher, tmp_path / "assets")
    assert not (tmp_path / "assets").exists()


@pytest.mark.parametrize(
    ("html", "error"),
    [
        ('<div id="home-root"></div>', "Preact Settings mount"),
        ('<div id="home-root"></div><div id="settings-root"></div>', "shared UI script"),
        (
            '<div id="home-root"></div><div id="settings-root"></div>'
            '<script src="js/launcher-ui.js"></script>',
            "shared UI stylesheet",
        ),
    ],
)
def test_launcher_requires_both_views_and_the_shared_bundle(launcher, tmp_path, html, error):
    (launcher / "dist/launcher/index.html").write_text(html)
    with pytest.raises(ValueError, match=error):
        build.build_launcher(launcher, tmp_path / "assets")
    assert not (tmp_path / "assets").exists()
