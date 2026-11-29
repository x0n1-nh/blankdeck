"""Read-only checks before installing: each is PASS, WARN or STOP."""

import platform

PASS, WARN, STOP = "PASS", "WARN", "STOP"
# The one combination tested on physical hardware (see docs/compatibility.md).
TESTED_MODEL, TESTED_TIZEN = "Q65B", "6.5"


def host_check(system=None, machine=None):
    system, machine = system or platform.system(), machine or platform.machine()
    if (system, machine) == ("Darwin", "arm64"):
        return PASS, "Computer", "macOS on Apple Silicon"
    return WARN, "Computer", f"{system} {machine} has not been tested"


def developer_check(info):
    if info.get("developerMode") != "1":
        return STOP, "Developer Mode", "off. Turn it on in Apps (README, Developer Mode) and restart the TV"
    return PASS, "Developer Mode", "on"


def compatibility_check(info, capability, allow_untested=False):
    model, tizen = str(info.get("modelName") or ""), str(capability.get("platform_version") or "")
    detail = f"model {model or 'unknown'}, Tizen {tizen or 'unknown'}"
    if TESTED_MODEL in model and tizen == TESTED_TIZEN:
        return PASS, "Compatibility", detail
    if allow_untested:
        return WARN, "Compatibility", detail + ": untested, continuing because --allow-untested was given"
    return STOP, "Compatibility", detail + ": untested. Only a Q65B with Tizen 6.5 has been tested"


def certificate_check(present, host):
    if present:
        return PASS, "Signing certificates", "found for this TV"
    return STOP, "Signing certificates", f"none for this TV. Run: blankdeck --tv {host} certs"


def launcher_check(found, own, legacy):
    if len(found) > 1:
        return (
            STOP,
            "Launchers",
            "two launcher packages are installed. Delete one on the TV before anything else",
        )
    if legacy in found:
        return (
            STOP,
            "Launchers",
            "the earlier launcher is installed. Save a backup there, then delete it on the TV",
        )
    if own in found:
        return PASS, "Launchers", "BlankDeck is installed; this will update it"
    return PASS, "Launchers", "no other launcher package listed"


def report(results):
    """Print the results and return True when nothing stops an installation."""
    for level, name, detail in results:
        print(f"{level:<4}  {name}: {detail}")
    return all(level != STOP for level, _name, _detail in results)
