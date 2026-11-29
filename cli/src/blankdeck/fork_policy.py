"""Commands this tool refuses to run, whatever starts them.

Native Home, root and release download code is not part of this project. What stays refused here are
the two requests that older instructions could still send to a command that exists.
"""

from blankdeck import releases

OWN_APP = (
    "'uninstall' never removes a launcher. For BlankDeck use 'blankdeck remove-launcher'; "
    "any launcher can be deleted on the TV: Home > Apps > Settings > Delete"
)
NO_DOWNLOAD = "this tool does not download releases. Install from a local app folder or .wgt path"


def uninstall_refusal(app_id):
    if app_id == "launcher" or app_id.split(".")[0] in releases.LAUNCHER_PACKAGE_IDS:
        return OWN_APP
    return None


def refusal(args):
    """Return why the parsed command is not allowed, or None."""
    if args.cmd == "uninstall":
        return uninstall_refusal(args.appid)
    if args.cmd == "install" and args.src == "launcher":
        return NO_DOWNLOAD
    return None
