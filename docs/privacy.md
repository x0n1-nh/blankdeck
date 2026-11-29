# Privacy and permissions

BlankDeck has no ads, telemetry, analytics, accounts or update checks, and weather is switched off. This page comes
from reading the source code. **Network traffic from a TV was not captured to confirm it.** BlankDeck does not change
what Samsung's software or your other apps send; see [TV settings for privacy](settings.md).

## Network connections

| What                                             | When                                                                                 | Where it goes                                                |
| ------------------------------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| BlankDeck screen to its background service       | While in use                                                                         | Inside the TV (port 47790)                                   |
| Background service to the TV's own app interface | To follow which apps are running                                                     | Inside the TV (port 8001)                                    |
| HDMI check using the TV's IP Control             | If you run the check in Settings > Inputs; later also to switch to an input it found | Inside the TV (port 1516); an access token is kept on the TV |
| Phone upload or backup page                      | Only while you have it open, at most 10 minutes                                      | Your home network (port 47791), plain HTTP with a PIN        |
| Picture from a web address                       | Only when you enter an address                                                       | That website, and any address it redirects to                |
| Web links and apps                               | When you open them                                                                   | The TV's browser or that app, under their own rules          |

The computer tool talks to your TV on your network. `discover` searches the local network. `certs` signs in to
Samsung and requests certificates from Samsung's servers. Building from source downloads packages from the npm and
Python package registries.

## Data kept on the TV

Your settings, dock, folders, web links, pictures, videos, icons and diagnostic logs. The tool copies logs to your
computer only when you run `blankdeck logs export` with the TV's address. Review the redacted ZIP before sharing it.
Removing BlankDeck removes its app data.

## TV permissions

| Permission                            | Used for                                                                             |
| ------------------------------------- | ------------------------------------------------------------------------------------ |
| `internet`                            | Talking to its own service, the upload page and pictures from a web address          |
| `filesystem.read`, `filesystem.write` | Your pictures, videos, icons and backups, including USB import, and private app data |
| `application.launch`                  | Opening apps and web links, and returning to BlankDeck from Home                     |
| `application.info`                    | Listing installed apps and seeing which one is running                               |
| `tv.window`                           | Showing a TV input (such as HDMI)                                                    |
| `tv.inputdevice`                      | Remote control keys                                                                  |

The package also declares a background service that starts with the TV and restarts automatically. On the test TV,
starting with the TV was **not** reliable; see [compatibility](compatibility.md).
