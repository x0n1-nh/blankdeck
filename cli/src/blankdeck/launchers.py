"""Rules about launcher packages on a TV, as pure functions over the TV's app list.

Two launcher packages must never be installed together: each starts a background service at boot, on the same
loopback port, and both can bring themselves to the front. These checks run in this tool only. Other
installation tools and the TV's own menus do not use them.
"""

from blankdeck import catalog, releases

# A retail TV lists far more apps than this. A shorter reply is treated as unreadable. This catches error
# replies and badly cut lists; it cannot prove that a longer list is complete.
MIN_LISTED_APPS = 10

UNREADABLE = "Could not read the TV's app list, so it is not safe to continue."
MIGRATE = (
    "Save a backup in its Settings (Backup & restore), delete it on the TV "
    "(Home > Apps > Settings > Delete), "
    "check with 'blankdeck apps --json' that it is gone, then try again."
)


def listed_apps(text):
    """Parse the TV's app list, refusing a reply that does not look like one."""
    apps = catalog.parse_applist(text)
    if sum("." in app["appid"] for app in apps) < MIN_LISTED_APPS:
        raise ValueError(UNREADABLE)
    return apps


def installed_launchers(apps):
    """The launcher packages named by any app, by its package field or its app ID prefix."""
    found = set().union(*(catalog.package_ids(app) for app in apps)) if apps else set()
    return found & set(releases.LAUNCHER_PACKAGE_IDS)


def second_launcher_refusal(apps, package):
    """Why installing this launcher package would leave two on the TV, or None."""
    others = installed_launchers(apps) - {package}
    if not others:
        return None
    return f"Another version of the launcher ({', '.join(sorted(others))}) is installed. {MIGRATE}"


def own_app_ids(apps):
    """The app IDs of this project's package, only when the list describes it unambiguously.

    Raises ValueError otherwise: removal is allowed only when the TV lists our exact app under our package,
    and nothing that claims our package by one field belongs elsewhere by the other.
    """
    ours = [app for app in apps if releases.PACKAGE_ID in catalog.package_ids(app)]
    if not ours:
        raise ValueError(f"{releases.APP_ID} is not installed.")
    prefix = releases.PACKAGE_ID + "."
    if any(app["pkgid"] != releases.PACKAGE_ID or not app["appid"].startswith(prefix) for app in ours):
        raise ValueError("The TV lists this package inconsistently. Nothing was removed.")
    if sum(app["appid"] == releases.APP_ID for app in ours) != 1:
        raise ValueError(f"The TV does not list exactly one {releases.APP_ID}. Nothing was removed.")
    return {app["appid"] for app in ours}
