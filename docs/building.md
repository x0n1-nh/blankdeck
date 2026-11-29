# Build and verify

## Tools
Node.js 22 (checked with 22.23.5) and Python 3.10 or later (checked with 3.12). JavaScript dependencies are
locked in `package-lock.json`. The Python versions used for checks are pinned in `.github/requirements-ci.txt`.

## Build the TV package
```
npm ci --ignore-scripts
npm run build
python3 tools/build_release.py launcher --output dist/release
```
This writes `blankdeck-launcher-<version>.wgt` (**unsigned**), `launcher-release.json` and `SHA256SUMS`.
Check them with `cd dist/release && shasum -a 256 -c SHA256SUMS`.

**Reproducibility:** the unsigned package has fixed file order, times and permissions. Two builds of the same
commit with the same tools should be byte-identical. The package records the commit and whether the folder had
uncommitted changes, so build from a clean checkout. Signed packages use certificates tied to your TV, so they
differ from user to user and cannot be compared.

## Sign and install
See [install.md](install.md). `blankdeck setup` and `blankdeck install` sign with your certificates on your
computer.

## Checks
```
npm run typecheck && npm run lint && npm run format:check
npm test && npm run test:components && npm run build && npm run test:service
npm run test:browser
python3 -m venv .venv && .venv/bin/pip install -r .github/requirements-ci.txt
.venv/bin/pip install --no-deps --no-build-isolation -e cli
.venv/bin/ruff check . && .venv/bin/ruff format --check . && .venv/bin/python -m pytest
```
