"""Files and folders that only the current user may read.

On Windows the mode bits mean little, so changing them is best effort and never fails the command.
"""

import os
from pathlib import Path

PRIVATE_DIR_MODE = 0o700
PRIVATE_FILE_MODE = 0o600


def _restrict(path, mode):
    try:
        os.chmod(path, mode)
    except OSError:
        if os.name != "nt":
            raise


def ensure_private_dir(path):
    """Create the folder if needed and make it private to the user, even if it already existed."""
    folder = Path(path)
    folder.mkdir(parents=True, exist_ok=True, mode=PRIVATE_DIR_MODE)
    _restrict(folder, PRIVATE_DIR_MODE)
    return folder


def restrict_private_file(path):
    """Correct the mode of an existing file."""
    _restrict(path, PRIVATE_FILE_MODE)


def write_private_text(path, text):
    """Write the text to a file that is private to the user, correcting an existing file's mode."""
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, PRIVATE_FILE_MODE)
    with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
        if os.name != "nt":
            os.fchmod(stream.fileno(), PRIVATE_FILE_MODE)
        stream.write(text)
