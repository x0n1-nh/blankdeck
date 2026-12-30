# Changelog

BlankDeck is based on [AeroTizen](https://github.com/helalaou/AeroTizen), from its commit `f8f815b`. For the history
up to that point, see AeroTizen's own changelogs.

## 3.19.2

- A settings backup with a very large list of input names is read in linear time instead of freezing the launcher.
- The Home-button service's private key exists only while the service owns its port, and a new one is made each
  time.
- Security: the Home-button service answers only requests addressed to this TV's own host names, a control
  route that nothing used is removed, and a Home mode left behind by an earlier version is reset at start.
- Security, command-line tool (4.0.1): its saved pairing token, app lists and session files are private to
  your user, and an existing file is corrected the next time it is used.
- Documented: open BlankDeck once after an update, so that its background service starts.
- Updated the build and test tools that had known vulnerabilities. The runtime libraries are unchanged.

## 3.19.1

- Removed unused weather photos, the Continue Watching feed providers, the online artwork lookup and screens that
  nothing opened. The package is much smaller.
- Corrected two Settings descriptions.
- Security: web pages, sandboxed frames and plain links can no longer read or steer the Home-button service; it
  answers only the launcher, using its private key.
- Security, command-line tool: a device ID can no longer choose where certificates are written; certificate files are
  private from creation; `debloat` refuses numbers outside its list and always asks before removing typed numbers.

## 3.19.0

- One layout choice: grid, scrolling, vertical or ultra-minimal. The vertical layout is on the left.
- App icons are inside Apps. PS5, HDMI inputs and web links on the dock can have their own logo.
- Faster response to the remote on Home and in Settings.

## 3.6.0 to 3.18.0 (development versions)

Compared with AeroTizen: root, Native Home, button remapping, the desktop app, release downloads, update checks and
all outside network requests removed; dock with folders, web links, HDMI inputs and PS5; app search and hidden apps;
backup and restore; your own wallpapers, videos and app icons; a Home-button service that can be switched off; a
guided installer with preflight, rollback and removal; new name and app ID.
