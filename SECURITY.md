# Security

BlankDeck is an early release, checked on one TV. It has had automated tests and AI-assisted code reviews by the same
AI provider that helped write it. It has **not** had an independent human or third-party security audit.

## Report a problem

Please report a vulnerability privately: open the repository's **Security** tab and choose **Report a vulnerability**.
If that button is not there, open an issue that asks for a private contact, without any technical detail.
Never include certificates, tokens, backup files, TV addresses or device identifiers.

Only the latest version is supported. There is no promised response time.

## What BlankDeck does not do

No root, exploits, firmware changes or service menu changes.

## Known weaknesses

- **Home-button service.** It listens only on the TV itself. It answers its control requests only to BlankDeck, using
  a private key. Until that key is stored (just after the service starts, or if storing it fails), a sandboxed frame on
  the TV could read the service's state, and a plain image link could steer it. The diagnostics upload route also
  accepts requests with a `null` origin. A request made right after the service restarts might use the old key
  (not observed).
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
- **Certificates.** Keep `~/.config/blankdeck` private. Do not share a signed package: it is signed with your own
  certificates.
- **Development tooling.** On 2026-12-30 `npm audit` reported 18 affected development packages (2 critical, 4 high,
  12 moderate), used to build, lint and test, and none in the runtime dependencies (`npm audit --omit=dev`). Do not
  expose the development server (`npm run dev`) to a network.
