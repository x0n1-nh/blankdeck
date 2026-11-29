# Contributing

BlankDeck's first release has a fixed scope. Bug reports and TV test reports are the most useful help.

- Run the checks in [docs/building.md](docs/building.md). Say what you tried on a TV, or that you did not.
- Before changing launcher code, read [AGENTS.md](AGENTS.md), [launcher/AGENTS.md](launcher/AGENTS.md),
  [component ownership](docs/component-structure.md), [styles](docs/styles.md) and [icons](docs/icons.md).
- The TV interface runs on Chromium 63 (ES2018). The background service must stay ES5.
- UI text lives in `launcher/src/shared/i18n/*.json`; keep the same keys and placeholders in every language.
- Not accepted: root or exploit code, firmware or service menu changes, Native Home replacement, telemetry,
  automatic network connections, and new permissions without a stated need.
- Never commit certificates, tokens, backup files, TV addresses or device identifiers.

BlankDeck is based on AeroTizen. Keep upstream copyright notices and credits.
