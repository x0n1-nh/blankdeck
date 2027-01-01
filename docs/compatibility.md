# Compatibility

Evidence levels: **TV** = seen on physical hardware. **Offline** = automated tests with a simulated TV or
browser. **Reported** = reported by others for AeroTizen, not checked here. **Unknown** = no evidence.

## TVs

| TV                             | Tizen | BlankDeck                       | Earlier builds of this code (as AeroTizen, up to 3.15.2)                             |
| ------------------------------ | ----- | ------------------------------- | ------------------------------------------------------------------------------------ |
| Samsung QE55Q65B (2022)        | 6.5   | TV: 3.18.0 to 3.19.2, see below | TV: install, dock, folders, search, backup, layouts, wallpapers (with recorded gaps) |
| Other 2022 Samsung models      | 6.5   | Unknown                         | Reported for AeroTizen on some Q60B sets; its features differ                        |
| Other years and Tizen versions |       | Unknown                         | Unknown. The interface is built for Chromium 63 and later                            |

All TV results come from one set, checked by its owner. They do not show how other TVs behave. The 3.19.2 results come
from a local build made before the release; its launcher files match the released source except for the build stamp
and two conditions that the updated build tool writes in an equivalent shorter form.

## Checked on the TV

| Feature                                                                                 | Version        | Result                                                                  |
| --------------------------------------------------------------------------------------- | -------------- | ----------------------------------------------------------------------- |
| Install under the app ID, name, icon, About logo                                        | 3.18.0, 3.19.0 | Worked                                                                  |
| Setup, picture upload from a phone, picture from a web address                          | 3.18.0         | Worked                                                                  |
| Grid, scrolling and vertical layouts; own logos for PS5, an HDMI input and a web link   | 3.19.0         | Worked                                                                  |
| Speed on Home and in Settings                                                           | 3.19.0         | Felt faster than 3.18.0; not timed                                      |
| Watcher: switch off and on; Home from BlankDeck, YouTube, Netflix and Spotify           | 3.18.0         | Worked. The Samsung Home can show briefly first, for example after Back |
| Watcher: volume, TV settings and a PS5 input left alone; the four-presses stop; standby | 3.18.0         | Worked. The live TV source item was not run                             |
| Update from 3.19.0; layout and logos kept                                               | 3.19.1         | Worked                                                                  |
| Home from YouTube; Samsung Home button; Watcher switch off and on                       | 3.19.1         | Worked. A TV restart was not repeated with 3.19.1                       |
| Update from 3.19.1; layout, logos and wallpaper kept                                    | 3.19.2         | Worked. The service stays stopped until BlankDeck is opened       |
| Home from an app; Watcher switch off and on; standby and wake                           | 3.19.2         | Worked                                                            |
| Picture upload, backup save and backup restore pages open and close                     | 3.19.2         | Worked                                                            |
| Rollback to AeroTizen 3.15.2, which also exercises `remove-launcher`                    | 3.18.0         | Worked, with no other app removed from the list                         |

## Known limits

| Situation                                                          | What happens                                                                                                                                                                |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| After a forced restart that ends on live TV                        | **The Home button stayed on the Samsung Home until BlankDeck was opened once**; then it worked. The cause is not established. Do not rely on BlankDeck starting with the TV |
| Home inside Prime Video, the Samsung browser, or on an HDMI source | The Watcher does not return (seen with AeroTizen builds, not repeated with BlankDeck)                                                                                       |

## Not yet shown to work on a TV

| Feature                                                                     | State                                |
| --------------------------------------------------------------------------- | ------------------------------------ |
| Saving a backup and restoring it in BlankDeck, including one from AeroTizen | Offline only                         |
| Starting after the TV was unplugged                                         | Not run with BlankDeck               |
| Behaviour with AeroTizen also installed                                     | Offline only; deliberately not tried |
| USB import of pictures and videos                                           | Unknown                              |

## Computer

| System                  | State                                                          |
| ----------------------- | -------------------------------------------------------------- |
| macOS on Apple Silicon  | Used for all development and TV installs                       |
| Linux                   | Automated checks pass on Ubuntu in CI. TV installation from Linux remains unverified. |
| macOS on Intel, Windows | Unknown                                                        |
