"""The one CI workflow stays checks-only and least-privilege."""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKFLOWS = sorted((ROOT / ".github/workflows").iterdir())
TEXT = (ROOT / ".github/workflows/ci.yml").read_text()


def test_there_is_exactly_one_workflow():
    assert [path.name for path in WORKFLOWS] == ["ci.yml"]


def test_every_action_is_pinned_to_a_commit():
    used = re.findall(r"uses:\s*(\S+)", TEXT)
    assert used
    for action in used:
        assert re.fullmatch(r"actions/[a-z-]+@[0-9a-f]{40}", action), action


def test_the_token_can_only_read_and_is_not_kept():
    assert TEXT.count("permissions:") == 1
    assert "\npermissions:\n  contents: read\n\n" in TEXT
    assert TEXT.count("persist-credentials: false") == TEXT.count("actions/checkout@")


def test_no_secrets_publication_or_removed_components():
    for forbidden in (
        "secrets.",
        "github.token",
        "pull_request_target",
        "workflow_run",
        ": write",
        "upload-artifact",
        "gh release",
        "npm publish",
        "twine",
        "build_home",
        "build_root",
        "dotnet",
        "sign-wgt",
        "aerotizen",
        "tizenslate",
    ):
        assert forbidden not in TEXT.lower(), forbidden


def test_every_path_and_npm_script_the_workflow_names_exists():
    import json

    scripts = json.loads((ROOT / "package.json").read_text())["scripts"]
    for name in re.findall(r"npm run ([\w:]+)", TEXT):
        assert name in scripts, name
    for path in (".github/requirements-ci.txt", "tools/build_release.py", "cli/pyproject.toml"):
        assert (ROOT / path).is_file(), path
