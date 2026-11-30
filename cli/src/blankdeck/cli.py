"""blankdeck: install and look after the launcher on a Samsung Tizen TV from your computer.

  blankdeck discover            find TVs on your network
  blankdeck status              model, Developer Mode, sdb capabilities
  blankdeck apps                list installed packages, classified
  blankdeck apps --json         list installed apps with their Tizen IDs
  blankdeck debloat             pick packages to remove, then remove them
  blankdeck debloat --remove PKGID[,PKGID...] [--yes]
  blankdeck certs               sign in to Samsung, create signing certs for this TV
  blankdeck preflight           check this computer and the TV before installing (changes nothing)
  blankdeck setup PATH          guided install: preflight, confirm the TV, sign + install
  blankdeck install PATH        sign + install a local app folder or .wgt
  blankdeck remove-launcher     remove BlankDeck, and nothing else, from the TV
  blankdeck rollback PATH       remove BlankDeck, then install the given earlier launcher package
  blankdeck uninstall APPID     remove another app you installed (not the launcher)
  blankdeck key KEY_VOLUP [n]   press a remote button
  blankdeck launch APPID        open an app and check that it came up
  blankdeck inspect launcher    restart the launcher with Chrome DevTools
  blankdeck inspect APPID       inspect another app (--port defaults to 9222)
  blankdeck logs open           open the local log folder
  blankdeck logs export         export a redacted diagnostic report

Add --tv IP to target a specific TV (otherwise the first one found is used).
"""

import argparse
import datetime
import json
import os
import re
import sys
import time
import xml.etree.ElementTree as ET
import zipfile
from collections import OrderedDict
from pathlib import Path
from tempfile import TemporaryDirectory

from blankdeck import (
    __version__,
    catalog,
    diagnostics,
    discover,
    fork_policy,
    launchers,
    preflight,
    private_files,
    releases,
    remote,
)
from blankdeck.device import DeviceSession
from blankdeck.sdb import SdbError, uninstall_failure_line

STATE_DIR = remote.CONFIG_DIR

DUID = re.compile(r"[A-Za-z0-9_-]{1,64}")


def pick_tv(args):
    if args.tv:
        return args.tv
    tvs = discover.discover()
    if not tvs:
        sys.exit("No Samsung TV found. Pass --tv <ip>.")
    if len(tvs) > 1:
        found = ", ".join(f"{tv['ip']} ({tv.get('model')})" for tv in tvs)
        sys.exit(f"More than one Samsung TV found: {found}. Choose one with --tv <ip>.")
    return tvs[0]["ip"]


def pick_target(args):
    """The TV a command will change: given with --tv, or found and then confirmed by the user."""
    if args.tv:
        return args.tv
    host = pick_tv(args)
    if input(f"Found one Samsung TV at {host}. Change this TV? [y/N] ").strip().lower() != "y":
        sys.exit("Cancelled. Nothing was changed.")
    return host


def snapshot(host, text):
    private_files.ensure_private_dir(STATE_DIR)
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    path = os.path.join(STATE_DIR, f"{host}-applist-{stamp}.txt")
    private_files.write_private_text(path, text)
    return path


def packages(applist_text):
    """Group apps into packages: {pkgid: {"apps": [...], "class": ...}}."""
    pkgs = OrderedDict()
    for app in catalog.parse_applist(applist_text):
        pkgs.setdefault(app["pkgid"], {"apps": []})["apps"].append(app)
    for _pkgid, pkg in pkgs.items():
        classes = [catalog.classify(a) for a in pkg["apps"]]
        # A package goes as a unit, so one protected app protects the whole package.
        pkg["class"] = (
            "protected" if "protected" in classes else "bloat" if "bloat" in classes else "optional"
        )
        pkg["name"] = min((a["name"] for a in pkg["apps"]), key=len)
    return pkgs


def require_sdb(host):
    try:
        return DeviceSession(host).connect()
    except SdbError as e:
        d = remote.info(host)
        sys.exit(
            f"sdb: {e}\nTV reports developerMode={d.get('developerMode')} "
            f"developerIP={d.get('developerIP')}. See README > Developer Mode."
        )


def cmd_discover(args):
    for tv in discover.discover():
        print(json.dumps(tv))


def cmd_status(args):
    host = pick_tv(args)
    d = remote.info(host)
    print(f"{d['name'].replace('&quot;', chr(34))}  {d.get('modelName')}  {host}")
    print(
        f"power={d.get('PowerState')} developerMode={d.get('developerMode')} "
        f"developerIP={d.get('developerIP')}"
    )
    if d.get("developerMode") == "1":
        with require_sdb(host) as s:
            print("sdb banner:", s.banner)
            for k, v in s.capability().items():
                print(f"  {k:<24} {v}")


def cmd_apps(args):
    host = pick_tv(args)
    with require_sdb(host) as s:
        text = s.applist()
    if args.json:
        apps = sorted(catalog.parse_applist(text), key=lambda app: (app["name"].casefold(), app["appid"]))
        print(json.dumps({"apps": [{"app_id": app["appid"], "name": app["name"]} for app in apps]}, indent=2))
        return
    print("snapshot:", snapshot(host, text))
    pkgs = packages(text)
    if args.raw:
        print(text)
        return
    for cls in ("bloat", "optional", "protected"):
        group = [(p, v) for p, v in pkgs.items() if v["class"] == cls]
        if cls == "protected" and not args.all:
            print(f"\n[protected] {len(group)} platform packages hidden (use --all)")
            continue
        print(f"\n[{cls}] {len(group)}")
        for pkgid, v in group:
            extra = f" (+{len(v['apps']) - 1} more)" if len(v["apps"]) > 1 else ""
            print(f"  {pkgid:<28} {v['name']}{extra}")


def cmd_debloat(args):
    host = pick_target(args)
    with require_sdb(host) as s:
        _debloat(args, host, s)


def _debloat(args, host, s):
    before = s.applist()
    print("snapshot:", snapshot(host, before))
    pkgs = packages(before)
    candidates = [(p, v) for p, v in pkgs.items() if v["class"] != "protected"]

    if args.remove:
        chosen = [p.strip() for p in args.remove.split(",") if p.strip()]
    else:
        print("\nRemovable packages:")
        for i, (pkgid, v) in enumerate(candidates, 1):
            print(f"  {i:>2}. [{v['class']:<8}] {v['name']:<36} {pkgid}")
        answer = input(
            "\nNumbers to remove (e.g. 1 3 5), 'bloat' for all bloat, or Enter to cancel: "
        ).strip()
        if not answer:
            return
        if answer == "bloat":
            chosen = [p for p, v in candidates if v["class"] == "bloat"]
        else:
            numbers = [int(n) for n in answer.replace(",", " ").split()]
            if any(n < 1 or n > len(candidates) for n in numbers):
                raise ValueError(f"Numbers must be from 1 to {len(candidates)}. Nothing was removed.")
            chosen = [candidates[n - 1][0] for n in numbers]

    for pkgid in chosen:
        if pkgid not in pkgs:
            sys.exit(f"{pkgid} is not installed.")
        if pkgs[pkgid]["class"] == "protected":
            sys.exit(f"{pkgid} is a protected platform package; refusing.")
    print("\nWill remove:")
    for pkgid in chosen:
        print(f"  {pkgs[pkgid]['name']:<36} {pkgid}")
    # --yes skips the question only for packages named on the command line, never for typed numbers.
    if not (args.yes and args.remove) and input("Proceed? [y/N] ").strip().lower() != "y":
        return

    current, refused = before, []
    for pkgid in chosen:
        out = s.uninstall(pkgs[pkgid]["apps"][0]["appid"]).strip()
        after = s.applist()
        gone = pkgid not in packages(after)
        print(f"{'removed' if gone else 'STILL PRESENT'}  {pkgs[pkgid]['name']} ({pkgid})")
        if not gone:
            reason = uninstall_failure_line(out) or out[-120:]
            print("   TV said:", reason or "(nothing)")
            refused.append(pkgs[pkgid]["name"])
        current = after
    print("snapshot:", snapshot(host, current))
    if refused:
        # Tizen 6+ retail firmware only lets sdb remove developer-installed apps.
        print(
            "\nThis firmware won't let sdb remove store/preloaded apps. Delete them on the TV instead:\n"
            "  Home > Apps > Settings (gear, top right) > select the app > Delete\n"
            "  Apps: " + ", ".join(refused)
        )


def cert_dir_for(duid):
    # The ID comes from the device on the network and becomes a folder name.
    if not DUID.fullmatch(duid):
        sys.exit("The TV sent a device ID with unexpected characters. Nothing was read or written.")
    return os.path.join(STATE_DIR, "certs", duid)


def cmd_certs(args):
    from blankdeck import certs

    host = pick_tv(args)
    with require_sdb(host) as s:
        duid = s.duid()
    out = cert_dir_for(duid)
    if os.path.exists(os.path.join(out, "distributor.p12")) and not args.force:
        print(f"Certificates for {duid} already exist in {out} (use --force to recreate).")
        return
    certs.create_profile(duid, out)
    print(f"Certificates for TV {duid} saved to {out}")


def app_metadata_of(src):
    """Read the application ID and widget version before opening a TV connection."""
    path = Path(src)
    if path.is_dir():
        xml = (path / "config.xml").read_bytes()
    elif path.is_file() and path.suffix.lower() == ".wgt":
        with zipfile.ZipFile(path) as archive:
            xml = archive.read("config.xml")
    else:
        raise ValueError(f"Not an app folder or .wgt file: {src}")
    root = ET.fromstring(xml)
    application = root.find("{http://tizen.org/ns/widgets}application")
    app_id = application.get("id", "") if application is not None else ""
    if not re.fullmatch(r"[A-Za-z0-9_.-]+", app_id):
        raise ValueError("config.xml has no valid <tizen:application id=...>")
    return app_id, root.get("version")


def verify_install(app_id, version, output, applist):
    """Require the exact app and reject an old installation after an install error."""
    statuses = []
    for line in output.splitlines():
        # IDs and filenames can contain words such as "Error" without describing a failure.
        if re.fullmatch(rf"\s*install\s+{re.escape(app_id)}\s*", line):
            continue
        if re.fullmatch(r"\s*package_path\s+\S+\s*", line):
            continue
        statuses.append(re.sub(r"app_id\[[A-Za-z0-9_.-]+\]", "", line))
    if re.search(r"\b(?:fail(?:ed|ure)?|error|denied|cannot)\b|\bcan\s+not\b", "\n".join(statuses), re.I):
        raise ValueError("The TV reported an installation error. See its reply above.")
    installed = next((app for app in catalog.parse_applist(applist) if app["appid"] == app_id), None)
    if installed is None:
        raise ValueError(f"The TV does not list {app_id} as installed.")
    installed_version = installed.get("version")
    if version and installed_version:
        if installed_version != version:
            raise ValueError(f"The TV reports version {installed_version}; expected {version}.")
        print(f"\nInstalled: {app_id} (version {installed_version} verified)")
        return installed_version
    # Captured vd_appinstall reply from a Samsung Frame; progress alone is not confirmation.
    completed = re.search(rf"app_id\[{re.escape(app_id)}\]\s+install completed\b", output, re.I)
    if not completed:
        raise ValueError("The TV did not confirm installation; the installed version is unverified.")
    print(f"\nTV confirmed installation: {app_id}. Installed version is unverified.")


def _install_signed(session, src, temporary, host):
    """Update in place with the saved signing profile and verify the TV's reply."""
    cdir = cert_dir_for(session.duid())
    if not os.path.exists(os.path.join(cdir, "distributor.p12")):
        sys.exit(f"No certificates for this TV yet. Run: blankdeck --tv {host} certs")
    return install_signed_package(session, src, temporary, cdir)


def refuse_second_launcher(session, app_id):
    """Stop before the TV would hold two launcher packages, which would fight for the screen and port."""
    package = app_id.split(".")[0]
    if package not in releases.LAUNCHER_PACKAGE_IDS:
        return
    reason = launchers.second_launcher_refusal(launchers.listed_apps(session.applist()), package)
    if reason:
        raise ValueError(reason)


def sdk_tool_path(session):
    tool_path = session.capability().get("sdk_toolpath", "/home/owner/share/tmp/sdk_tools")
    if not re.fullmatch(r"(?:/[A-Za-z0-9_-][A-Za-z0-9_.-]*)+/?", tool_path):
        raise ValueError("The TV reported an invalid SDK tools path.")
    return tool_path.rstrip("/")


def sign_package(src, app_id, temporary, cdir):
    from blankdeck import signer

    signed = Path(temporary) / f"{app_id.split('.')[0]}-signed.wgt"
    signer.sign_wgt(src, signed, cdir)
    return signed


def device_profile(cdir):
    with open(os.path.join(cdir, "device-profile.xml"), "rb") as f:
        return f.read()


def deliver_package(session, app_id, version, signed, tool_path, profile):
    """Use the standard Samsung developer install command and verify the TV's reply."""
    session.push(profile, f"{tool_path}/device-profile.xml")
    output = session.install(app_id, signed.read_bytes(), tool_path)
    print(output.strip())
    return verify_install(app_id, version, output, session.applist())


def install_signed_package(session, src, temporary, cdir):
    """Sign with the local signing profile and install, never beside another launcher package."""
    app_id, version = app_metadata_of(src)
    refuse_second_launcher(session, app_id)
    tool_path = sdk_tool_path(session)
    signed = sign_package(src, app_id, temporary, cdir)
    return deliver_package(session, app_id, version, signed, tool_path, device_profile(cdir))


def cmd_install(args):
    try:
        with TemporaryDirectory(prefix="blankdeck-install-") as temporary:
            app_metadata_of(args.src)
            host = pick_target(args)
            with require_sdb(host) as s:
                _install_signed(s, args.src, temporary, host)
    except (OSError, ValueError, zipfile.BadZipFile, ET.ParseError, KeyError, SdbError) as exc:
        sys.exit(f"Install failed: {exc}")


def preflight_results(host, allow_untested):
    """Run every read-only check. Returns the results and stops early when the TV cannot be queried."""
    info = remote.info(host)
    results = [preflight.host_check(), preflight.developer_check(info)]
    if results[-1][0] == preflight.STOP:
        return results
    try:
        with DeviceSession(host).connect() as session:
            results.append((preflight.PASS, "TV connection", "sdb connected"))
            results.append(preflight.compatibility_check(info, session.capability(), allow_untested))
            certificate = os.path.join(cert_dir_for(session.duid()), "distributor.p12")
            results.append(preflight.certificate_check(os.path.exists(certificate), host))
            try:
                found = launchers.installed_launchers(launchers.listed_apps(session.applist()))
            except ValueError as error:
                results.append((preflight.STOP, "Launchers", str(error)))
            else:
                results.append(
                    preflight.launcher_check(found, releases.PACKAGE_ID, releases.LEGACY_PACKAGE_ID)
                )
    except SdbError as error:
        results.append((preflight.STOP, "TV connection", f"sdb failed: {error}. Check the developer IP"))
    return results


def cmd_preflight(args):
    if not preflight.report(preflight_results(pick_tv(args), args.allow_untested)):
        sys.exit("Preflight stopped: fix the STOP items. Nothing was changed.")


def cmd_setup(args):
    try:
        app_id, version = app_metadata_of(args.src)
    except (OSError, ValueError, zipfile.BadZipFile, ET.ParseError, KeyError) as error:
        sys.exit(f"Setup failed: {error}")
    if app_id != releases.APP_ID:
        sys.exit(f"Setup installs {releases.APP_ID} only; this package is {app_id}.")
    host = pick_tv(args)
    if not preflight.report(preflight_results(host, args.allow_untested)):
        sys.exit("Setup stopped: fix the STOP items. Nothing was changed.")
    if input(f"Install BlankDeck {version} on the TV at {host}? [y/N] ").strip().lower() != "y":
        sys.exit("Cancelled. Nothing was changed.")
    args.tv = host
    cmd_install(args)
    print(
        "\nNext, on the TV: open BlankDeck, then Settings > Backup & restore if you have a backup file. "
        "Add your pictures, videos and custom icons again; backups do not contain them."
    )


LOSS_NOTICE = """This removes BlankDeck from the TV, with everything it stored:
  - settings, dock, folders, hidden apps and web links, unless you saved a backup file
  - your pictures, videos and custom icons (backup files never contain them)
In BlankDeck, save a backup first: Settings > Backup & restore."""


def confirm_removal():
    print(LOSS_NOTICE)
    # Deliberately no --yes: the word typed here is the confirmation.
    if input(f"Type {releases.PACKAGE_ID} to remove it: ").strip() != releases.PACKAGE_ID:
        sys.exit("Cancelled. Nothing was removed.")


def remove_own_launcher(session, host):
    """Uninstall this project's package only, then check that nothing else disappeared.

    The only value ever sent to the TV's uninstall command is the constant releases.APP_ID.
    """
    before_text = session.applist()
    before = launchers.listed_apps(before_text)
    own = launchers.own_app_ids(before)
    confirm_removal()
    print("snapshot:", snapshot(host, before_text))
    output = session.uninstall(releases.APP_ID).strip()
    check = "Check with 'blankdeck apps --json' and the TV's Apps screen."
    try:
        after = {app["appid"] for app in launchers.listed_apps(session.applist())}
    except (ValueError, SdbError) as error:
        raise ValueError(f"The result is unverified: {error} {check}") from error
    missing = {app["appid"] for app in before} - own - after
    if missing:
        raise ValueError(
            f"Unexpected: other apps are no longer listed ({', '.join(sorted(missing))}). {check}"
        )
    if own & after:
        reason = uninstall_failure_line(output) or output[-120:]
        raise ValueError(f"BlankDeck is still installed. TV said: {reason or '(nothing)'}")
    print("Removed BlankDeck. The other listed apps are unchanged.")


def cmd_remove_launcher(args):
    host = pick_target(args)
    try:
        with require_sdb(host) as s:
            remove_own_launcher(s, host)
    except (OSError, ValueError, SdbError) as exc:
        sys.exit(f"Removal failed: {exc}")


def cmd_rollback(args):
    """Replace BlankDeck with an earlier launcher package. Never relies on the TV accepting a downgrade."""
    try:
        app_id, version = app_metadata_of(args.src)
        package = app_id.split(".")[0]
        if package not in releases.LAUNCHER_PACKAGE_IDS or app_id != f"{package}.Home":
            sys.exit(f"Rollback needs a launcher package; this one is {app_id}.")
        host = pick_target(args)
        with TemporaryDirectory(prefix="blankdeck-rollback-") as temporary, require_sdb(host) as s:
            cdir = cert_dir_for(s.duid())
            if not os.path.exists(os.path.join(cdir, "distributor.p12")):
                sys.exit(f"No certificates for this TV yet. Run: blankdeck --tv {host} certs")
            apps = launchers.listed_apps(s.applist())
            if launchers.installed_launchers(apps) != {releases.PACKAGE_ID}:
                sys.exit(
                    "Rollback starts from a TV with BlankDeck as its only launcher package. "
                    "Without it, use 'blankdeck install'. Nothing was changed."
                )
            # Everything that can fail without touching the TV happens before anything is removed.
            tool_path = sdk_tool_path(s)
            profile = device_profile(cdir)
            signed = sign_package(args.src, app_id, temporary, cdir)
            finish = f"To finish, run: blankdeck --tv {host} install {args.src}"
            try:
                remove_own_launcher(s, host)
            except (OSError, ValueError, SdbError) as exc:
                sys.exit(
                    f"Rollback stopped at removal: {exc}\n"
                    f"Run 'blankdeck --tv {host} apps --json'. If BlankDeck is gone: {finish}. "
                    "If it is still listed, run rollback again."
                )
            try:
                refuse_second_launcher(s, app_id)
                deliver_package(s, app_id, version, signed, tool_path, profile)
            except (OSError, ValueError, SdbError) as exc:
                sys.exit(
                    f"BlankDeck was removed but {app_id} {version} was not installed: {exc}\n"
                    f"The TV's own Home still works. {finish}"
                )
    except (OSError, ValueError, zipfile.BadZipFile, ET.ParseError, KeyError, SdbError) as exc:
        sys.exit(f"Rollback failed: {exc}")
    print("Rolled back. Open the launcher and restore your backup file; add pictures and icons again.")


def cmd_uninstall(args):
    # Checked here as well as in main(), so calling this function directly cannot skip it.
    reason = fork_policy.uninstall_refusal(args.appid)
    if reason:
        sys.exit(f"Blocked: {reason}.")
    app_id = args.appid
    if not re.fullmatch(r"[A-Za-z0-9_.-]+", app_id):
        sys.exit("Expected an application ID (letters, digits, _, . or -).")
    with require_sdb(pick_target(args)) as s:
        installed = {a["appid"]: a for a in catalog.parse_applist(s.applist())}
        if app_id not in installed:
            sys.exit(f"{app_id} is not installed.")
        if catalog.package_ids(installed[app_id]) & set(releases.LAUNCHER_PACKAGE_IDS):
            sys.exit(f"Blocked: {fork_policy.OWN_APP}.")
        name = installed[app_id]["name"]
        if not args.yes and input(f"Uninstall {name} ({app_id})? [y/N] ").strip().lower() != "y":
            return
        out = s.uninstall(app_id).strip()
        if app_id in {a["appid"] for a in catalog.parse_applist(s.applist())}:
            reason = uninstall_failure_line(out) or out[-120:]
            sys.exit(f"{name} is still installed. TV said: {reason or '(nothing)'}")
        print(f"Uninstalled {name} ({app_id}).")


def cmd_key(args):
    with remote.Remote(pick_tv(args)) as r:
        r.key(args.key, args.times)


def wait_on_screen(host, app_id, seconds=12.0):
    """Poll the TV until app_id reports visible; returns the last status (None if unknown)."""
    deadline, status = time.monotonic() + seconds, None
    while True:
        status = remote.app_status(host, app_id) or status
        if (status and status.get("visible")) or time.monotonic() >= deadline:
            return status
        time.sleep(0.5)


def cmd_launch(args):
    host = pick_tv(args)
    diagnostics.event("app.launch_requested", app_id=args.appid)
    accepted, reply = remote.rest_launch(host, args.appid)
    print(f"REST launch: {reply}")
    if not accepted:
        # Older firmware may only take launches over the remote channel.
        try:
            with remote.Remote(host) as r:
                answer = r.launch(args.appid)
            print(f"remote-channel launch: {'no reply' if answer is None else answer}")
            accepted = answer in (200, "200")  # TVs that reply send 200 on success, an error code otherwise
        except Exception as e:
            print(f"remote-channel launch failed: {e}")
    diagnostics.event("app.launch_result", app_id=args.appid, accepted=accepted)
    status = wait_on_screen(host, args.appid)
    diagnostics.event(
        "app.visibility",
        app_id=args.appid,
        status="confirmed" if status and status.get("visible") else "unconfirmed",
    )
    if status is None:
        print(f"{args.appid}: the TV doesn't report this app's state. Check the screen.")
        if not accepted:
            sys.exit("The TV did not confirm the launch.")
        return
    print(f"{args.appid}: running={status.get('running')} visible={status.get('visible')}")
    if status.get("visible"):
        return
    if accepted and status.get("running"):
        # Some apps (YouTube, Prime Video) never report themselves on screen.
        print("The TV accepted the launch, but doesn't report the app as on screen. Check the screen.")
        return
    sys.exit(f"{args.appid} did not come to the screen.")


def cmd_inspect(args):
    from blankdeck import inspect_app

    app_id = releases.APP_ID if args.appid == "launcher" else args.appid
    if not re.fullmatch(r"[A-Za-z0-9_.-]+", app_id):
        sys.exit("Expected 'launcher' or an application ID (letters, digits, _, . or -).")
    if not 1 <= args.port <= 65535:
        sys.exit("--port must be between 1 and 65535.")
    try:
        inspect_app.run(pick_tv(args), app_id, args.port)
    except KeyboardInterrupt:
        print("\nInspector stopped.")
    except (OSError, SdbError) as exc:
        sys.exit(f"Inspect failed: {exc}")


def cmd_logs(args):
    try:
        if args.logs_command == "open":
            diagnostics.open_logs(STATE_DIR)
            return
        output = args.output or Path(f"blankdeck-diagnostics-{datetime.datetime.now():%Y%m%d-%H%M%S}.zip")
        path, tv_state = diagnostics.export_logs(STATE_DIR, output, args.tv)
        print(f"Diagnostic report: {path}")
        print(f"TV logs: {tv_state}. Recovery backups and credentials are excluded.")
    except (OSError, ValueError) as error:
        sys.exit(f"Diagnostic logs failed: {error}")


def build_parser():
    parser = argparse.ArgumentParser(
        prog="blankdeck", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--tv", help="TV IP address")
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("discover").set_defaults(fn=cmd_discover)
    sub.add_parser("status").set_defaults(fn=cmd_status)
    p = sub.add_parser("apps")
    p.add_argument("--all", action="store_true")
    formats = p.add_mutually_exclusive_group()
    formats.add_argument("--raw", action="store_true", help="print the TV's original app list")
    formats.add_argument("--json", action="store_true", help="list apps and Tizen IDs as JSON")
    p.set_defaults(fn=cmd_apps)
    p = sub.add_parser("debloat")
    p.add_argument("--remove")
    p.add_argument("--yes", action="store_true")
    p.set_defaults(fn=cmd_debloat)
    p = sub.add_parser("certs")
    p.add_argument("--force", action="store_true")
    p.set_defaults(fn=cmd_certs)
    p = sub.add_parser("preflight", help="check this computer and the TV; changes nothing")
    p.add_argument("--allow-untested", action="store_true", help="accept an untested model or Tizen version")
    p.set_defaults(fn=cmd_preflight)
    p = sub.add_parser("setup", help="guided install with preflight and confirmation")
    p.add_argument("src", help="a local BlankDeck app folder or .wgt file")
    p.add_argument("--allow-untested", action="store_true", help="accept an untested model or Tizen version")
    p.set_defaults(fn=cmd_setup)
    p = sub.add_parser("install")
    p.add_argument("src", help="a built app folder (dist/launcher) or a .wgt file")
    p.set_defaults(fn=cmd_install)
    sub.add_parser("remove-launcher", help="remove BlankDeck, and nothing else").set_defaults(
        fn=cmd_remove_launcher
    )
    p = sub.add_parser("rollback", help="replace BlankDeck with an earlier launcher package")
    p.add_argument("src", help="a local .wgt file or app folder of the earlier launcher")
    p.set_defaults(fn=cmd_rollback)
    p = sub.add_parser("uninstall", help="remove another app you installed")
    p.add_argument("appid", help="an application ID")
    p.add_argument("--yes", action="store_true", help="don't ask for confirmation")
    p.set_defaults(fn=cmd_uninstall)
    p = sub.add_parser("key")
    p.add_argument("key")
    p.add_argument("times", nargs="?", type=int, default=1)
    p.set_defaults(fn=cmd_key)
    p = sub.add_parser("launch")
    p.add_argument("appid")
    p.set_defaults(fn=cmd_launch)
    p = sub.add_parser("inspect", help="restart an app with its web inspector")
    p.add_argument("appid", help="'launcher' or an application ID")
    p.add_argument("--port", type=int, default=9222, help="local inspector port (default: 9222)")
    p.set_defaults(fn=cmd_inspect)
    p = sub.add_parser("logs", help="open local logs or export a redacted diagnostic report")
    commands = p.add_subparsers(dest="logs_command", required=True)
    commands.add_parser("open", help="open the local log folder").set_defaults(fn=cmd_logs)
    p = commands.add_parser("export", help="export PC logs; add --tv IP to also fetch TV logs")
    p.add_argument("--output", type=Path, help="new ZIP path; existing files are never overwritten")
    p.set_defaults(fn=cmd_logs)
    return parser


def main():
    args = build_parser().parse_args()
    reason = fork_policy.refusal(args)
    if reason:
        sys.exit(f"Blocked: {reason}.")
    diagnostics.run_logged(args, args.fn, STATE_DIR)


if __name__ == "__main__":
    main()
