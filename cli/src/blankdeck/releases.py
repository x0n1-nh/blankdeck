"""Identity of the launcher package this tool manages. Nothing here uses the network."""

APP_ID = "BlankDeck1.Home"
PACKAGE_ID = "BlankDeck1"
# The identity used up to 3.16.0 (upstream's). Kept so the tool still protects it, and for rollback.
LEGACY_PACKAGE_ID = "DclHome001"
# These two packages must never be installed together: both run an on-boot service on the same port.
LAUNCHER_PACKAGE_IDS = (PACKAGE_ID, LEGACY_PACKAGE_ID)
