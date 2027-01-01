# Security

BlankDeck is an early-stage project. Testing has been performed on a single Samsung TV model, alongside automated tests
and code reviews. The project has not undergone an independent third-party security audit.

## Supported versions

| Component               | Supported version                       |
| ----------------------- | --------------------------------------- |
| Launcher                | The one in the [latest release][latest] |
| Command-line tool (CLI) | The one included in that release        |

[latest]: https://github.com/x0n1-nh/blankdeck/releases/latest

Security fixes are not made for older versions.

## Report a vulnerability

Please report it privately with [GitHub's report form](https://github.com/x0n1-nh/blankdeck/security/advisories/new).
You need a GitHub account. If the form is not available, open an issue that asks for a private contact, without any
technical detail.

Never include certificates, tokens, backup files, TV addresses or device identifiers. There is no promised response time.

## Security updates

### Launcher 3.19.2 and CLI 4.0.1 (31 December 2026)

[Release and update steps](https://github.com/x0n1-nh/blankdeck/releases/tag/launcher-v3.19.2)

- **Launcher, fixed in 3.19.2.** Other software on the TV could stop the Home button from returning to BlankDeck, without
  the launcher's private key. The change stayed after a restart. Related AeroTizen advisory:
  [GHSA-p5rh-r7gg-w5jj](https://github.com/helalaou/aerotizen/security/advisories/GHSA-p5rh-r7gg-w5jj).
- **CLI, fixed in 4.0.1.** The TV pairing token was saved with default file permissions, so other users of a shared
  computer may have been able to read it. Related AeroTizen advisory:
  [GHSA-q4xg-5xv2-4ch5](https://github.com/helalaou/aerotizen/security/advisories/GHSA-q4xg-5xv2-4ch5).

Both issues are in code that BlankDeck inherited from [AeroTizen](https://github.com/helalaou/aerotizen). The two projects
number their versions separately and fixed the issues in different ways. The version numbers and update steps in
AeroTizen's advisories do not apply to BlankDeck: its launcher 3.19.1 and CLI 4.0.0 are affected.

The BlankDeck fixes were checked with automated tests, using a simulated TV for the launcher. The issues were not
reproduced on a real TV. The [release notes](docs/release-notes/3.19.2.md) list what was and was not tested.

## What BlankDeck does not do

No root, exploits, firmware changes or service menu changes.

## Known weaknesses

- **Home-button service.** It listens only on the TV's local address and uses a private key to restrict control requests to
  BlankDeck. This protection has limits. Until the key is stored (just after the service starts, or if storing it
  fails), a sandboxed frame on the TV could read the service's state, and a plain image link could steer it. The
  diagnostics upload route also accepts requests with a `null` origin. A request sent just after the service restarts
  might still use the previous key and be refused (not observed).
- **Content policy.** BlankDeck's page limits only script network requests (`connect-src`). It does not limit images,
  media or frames.
- **Phone uploads and backups.** While you have this page open from Settings, it is reachable by devices on your home
  network over plain HTTP, protected by a PIN. It closes after 10 minutes at most, or after 5 wrong PINs. Use it only
  on a network you trust. A backup file contains your web link addresses.
- **Pictures from a web address.** The TV connects only to ports 80 and 443 and refuses private network addresses,
  including after redirects. It cannot recognise your router's public address or other segments of your home IPv6
  network. See the comment in `launcher/src/service/wallpaperNetwork.ts`.
- **Developer Mode.** Installing needs Samsung's Developer Mode, which lets the computer whose address you enter
  control apps on the TV. Use your own computer's address.
- **Certificates and pairing tokens.** The CLI keeps them in `~/.config/blankdeck`, or in `~/.config/aerotizen` if only
  that folder exists. Keep the folder private. If both exist, the CLI does not use or correct the AeroTizen one. On
  Windows, the file permissions that the CLI sets have little effect. Do not share a signed package: it is signed with
  your own certificates.
- **Development server.** Do not expose it (`npm run dev`) to a network.

## Automated checks

[GitHub Actions](.github/workflows/ci.yml) runs on every pull request and every push to `main`. It runs the tests
and linting for the launcher and the CLI, type checks and browser tests for the launcher, and a check that two builds of
the unsigned launcher package are identical. None of these checks uses a real TV.

It also runs `npm audit` on the npm packages, development packages included, and fails on high or critical
vulnerabilities. Lower severities do not fail it, Python packages are not checked, and a vulnerability published after
the last run is found only by the next one.
