# Install, move, roll back and remove

> **What was checked on a TV** (one Samsung QE55Q65B, Tizen 6.5): installing with `setup` (3.18.0 and 3.19.0),
> deleting AeroTizen in the TV menu first, and `rollback` to AeroTizen 3.15.2 (3.18.0). **Not checked on a TV:**
> restoring a backup in BlankDeck and the behaviour with both launchers installed. Updating 3.19.0 to 3.19.1 and 3.19.1 to 3.19.2
> with `setup` kept the layout and logos.
> Details: [compatibility](compatibility.md).

## What you need

- A Samsung TV with **Developer Mode** on, with your computer's address set as the developer IP.
- A computer with Python 3.10 or later. Only macOS on Apple Silicon has been tested.
- A BlankDeck package or app folder ([build it](building.md)), and a Samsung account to create signing
  certificates for your TV.

```
python3 -m venv .venv
.venv/bin/pip install ./cli
```

In the commands below, `blankdeck` means `.venv/bin/blankdeck`.

## First install

1. `blankdeck discover` lists TVs on your network (a local search; nothing is sent elsewhere). If it finds
   none, use `--tv <TV address>`.
2. `blankdeck --tv <address> certs` signs in to Samsung in your browser and creates certificates for this TV.
   This is the only step that contacts Samsung. Keep the certificate folder (`~/.config/blankdeck`) private and
   safe: without the same certificates you may be unable to update or roll back. If you used AeroTizen's tool,
   its existing `~/.config/aerotizen` folder stays in use.
3. `blankdeck --tv <address> preflight` checks the computer and the TV and changes nothing.
4. `blankdeck --tv <address> setup <package or folder>` runs the checks again, asks you to confirm, then signs
   and installs.

`preflight` stops on any model other than a Q65B with Tizen 6.5. `--allow-untested` lets you continue at your
own risk. Without `--tv`, no command chooses between several TVs, and `setup`, `install`, `rollback`, `remove-launcher`,
`uninstall` and `debloat` also ask you to confirm the one found. If both `~/.config/blankdeck` and
`~/.config/aerotizen` exist, only the first is used.

## Never keep two launchers installed

BlankDeck and AeroTizen (and builds of either) each start a background service at boot. Both use the same
local port and both can bring themselves to the front.

What is checked, and where:

| Way of installing                                            | Protection                                                                                                                                                                    |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `blankdeck setup`, `install`, `rollback`                     | Refuses if the other launcher is listed, or if the app list cannot be read. A list shorter than 10 apps counts as unreadable; a longer list cannot be proven complete         |
| Any other tool (Tizen Studio, `sdb install`), USB or a store | **None.** Nothing can stop the installation                                                                                                                                   |
| Running, after any installation                              | If BlankDeck's service finds AeroTizen installed, it stays idle: no Watcher. If its port is taken, it waits and retries every 30 seconds. The BlankDeck screen shows a notice |

These runtime checks make **BlankDeck** stand aside. They cannot stop AeroTizen, which may still take the
foreground, and they have not been tested on a TV with both installed. If the TV cannot say whether AeroTizen is installed,
BlankDeck's Watcher keeps running. **To recover:** delete one of the two on the TV
(Home > Apps > Settings > Delete), then restart the TV.

## Move from AeroTizen 3.15.2

BlankDeck installs as a separate app. It cannot read AeroTizen's data, so use a backup file.

1. In AeroTizen: Settings > Backup & restore, save a backup to your phone or computer. It contains your web
   link addresses: keep it private.
2. Keep the AeroTizen package you have installed, and your certificates, for rolling back.
3. **Not in any backup:** your pictures, videos and custom app icons. Keep the original files; you will add
   them again.
4. Check the backup file exists and is not empty. Do not continue without it.
5. On the TV, delete AeroTizen: Home > Apps > Settings > Delete. The tool never does this for you.
6. `blankdeck --tv <address> apps --json` must no longer list `DclHome001`.
7. Install BlankDeck with `setup`.
8. In BlankDeck: Settings > Backup & restore, restore the file. Then add pictures, videos and icons again.
9. Check the dock, folders, hidden apps, web links and layout; check the Watcher switch, press Home from
   another app, and try standby.

Settings saved by AeroTizen 3.15.2 restore unchanged in an offline test, and a BlankDeck backup is accepted by
the 3.15.2 code. Neither was tried on a TV.

## After an update

Installing a new version over an old one can stop BlankDeck's background service. It starts again when BlankDeck is
opened, so **open BlankDeck once after every update**. Until then the Home button stays on the Samsung Home. This was
seen on the TV when updating from 3.19.1.

## After a TV restart

If the TV restarts to live TV, **open BlankDeck once**. In the TV test the Home button stayed on the Samsung Home
until then.

## Roll back

`blankdeck --tv <address> rollback <earlier launcher package>`

It signs the earlier package first, so a signing problem changes nothing. It then removes BlankDeck (after you
type `BlankDeck1`) and installs the earlier package as a fresh install; it does not depend on the TV accepting
a downgrade. Save a BlankDeck backup before you start, and restore it afterwards. If the install fails after
removal, the TV's own Home still works and the tool prints the command that finishes the job.

## Remove BlankDeck

`blankdeck --tv <address> remove-launcher`

It sends one uninstall request, for `BlankDeck1.Home`, only when the TV lists that app consistently. It asks you
to type `BlankDeck1`, then reads the app list again and reports success only if BlankDeck is gone and every
other app listed before is still there. It changes no TV settings. Removing the app removes its settings,
pictures, videos and icons. `blankdeck uninstall` never removes a launcher. You can always delete it on the TV
instead.

If a command is interrupted, run `blankdeck --tv <address> apps --json` to see what is installed before trying
again.

## Logs

`blankdeck logs export` writes a redacted ZIP from your computer; add `--tv <address>` to include TV logs.
Review it before sharing.
