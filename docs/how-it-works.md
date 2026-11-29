# How BlankDeck works

| Part               | What it is                                                                                       | Where                  |
| ------------------ | ------------------------------------------------------------------------------------------------ | ---------------------- |
| Launcher           | The Home and Settings screens, written in TypeScript with Preact, built for Chromium 63 (ES2018) | `launcher/src`         |
| Background service | An ES5 service on the TV that runs the Home-button Watcher, phone uploads and downloads          | `launcher/src/service` |
| Computer tool      | The `blankdeck` command: certificates, signing, installing, rollback and removal                 | `cli`                  |

BlankDeck is a normal TV app. It does not replace Samsung's Home. The **Watcher** notices when an app you opened from
BlankDeck leaves the screen and then opens BlankDeck again, so the Samsung Home may show briefly first. You can switch
it off. If its relaunches are not confirmed, or happen too often, it stops until BlankDeck is seen again.

The launcher and service talk over a connection that stays inside the TV. The service writes a new private key each
time it starts, and the launcher sends it with control requests. See [Security](../SECURITY.md) for its limits and
[Privacy and permissions](privacy.md) for every network connection.

For code ownership and styling, see [component structure](component-structure.md) and [styles](styles.md).
