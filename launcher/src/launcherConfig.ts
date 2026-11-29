import type { LauncherConfig } from "./contracts/launcher";

export const launcherConfig: LauncherConfig = {
  APP_ID: "BlankDeck1.Home",
  SERVICE_ID: "BlankDeck1.Watcher",
  SERVICE_URL: "http://127.0.0.1:47790",

  STORAGE_KEY: "aerotizen.settings.v1",

  // Remote control key codes (Tizen TV).
  KEY: {
    LEFT: 37,
    UP: 38,
    RIGHT: 39,
    DOWN: 40,
    ENTER: 13,
    BACK: 10009,
    ESC: 27,
    IME_DONE: 65376,
    IME_CANCEL: 65385,
  },

  // Apps placed on the dock the first time, by exact app ID or name prefix, in this order.
  // Q65B fork: PS5 (PS5_ID) is placed first, then these apps.
  DEFAULT_HOME_APPS: ["youtube", "netflix", "prime video", "rJeHak5zRg.Spotify", "org.tizen.browser"],
  // Q65B fork: app added to existing docks by the one-time dock revision 2 (see migrateDock).
  SPOTIFY_APP_ID: "rJeHak5zRg.Spotify",

  // Q65B fork: preinstalled apps that the store-package filter would hide, and their dock names.
  BROWSER_APP_ID: "org.tizen.browser",
  EXTRA_APP_IDS: ["org.tizen.browser"],
  APP_NAME_OVERRIDES: { "org.tizen.browser": "Internet" },

  // Q65B fork: non-app dock entries. IDs must match /^[A-Za-z0-9_.-]+$/ to be saved.
  PS5_ID: "__ps5",
  PS5_LABEL: /\b(ps5|ps 5|playstation)\b/i,
  WEB_LINK_PREFIX: "__web.",

  // Q65B fork: IDs under which this TV's local API (:8001) reports visibility, read from the TV's own
  // app list (sdb vd_applist: app_tizen_id -> app_id, 2026-11-26). The watcher queries these; under the
  // Tizen ID, YouTube/Spotify always report visible:false and the browser is unknown (404).
  // Apps installed later fall back to the catalog's preloaded store ID, then to their Tizen ID.
  TV_STORE_IDS: {
    "9Ur5IzDKqV.TizenYouTube": "111299001912",
    "org.tizen.netflix-app": "3201907018807",
    "org.tizen.primevideo": "3201910019365",
    "rJeHak5zRg.Spotify": "3201606009684",
    "org.tizen.browser": "3202010022079",
    "MCmYXNxgcu.DisneyPlus": "3201901017640",
    "5im3FztIhW.RaiTVtizen": "111399002034",
    "Jz7aUrV2Q4.Twitch": "3202203026841",
    "J9fZJDMi1v.SecurityCenter": "3202009021877",
    "jcz0WrZYdy.NOWTV": "3201803015896",
    "com.samsung.tv.aria-video": "3201807016597",
    "vbUQClczfR.Wuakitv": "3201511006428",
    "AQKO41xyKP.AmazonAlexa": "3202004020626",
    "1UboMJ63Zk.QVCIT": "3202405035334",
    "w0wZu3xkQq.GeForceNOW": "3202102023078",
    "GHI3a0zMSx.XboxGamePass": "3202203026799",
    "CmeyUlnhYY.LunaWebApp": "3202203026819",
    "MgHemrrXb9.StadiaSiren": "3202203026899",
    "yu1NM3vHsU.DAZN": "3201806016390",
    "IewQEY143t.GoogleDuoWeb": "3202008021439",
    "kIciSQlYEM.plex": "3201512006963",
    "MiUDVawh7P.UtomikTizen": "3202108024634",
    "niftytizen.NiftyGateway": "3202201026324",
    "g3zzYA7yO8.InfinityNew": "3201609010702",
  },
  INPUT_ENTRY_PREFIX: "__in.",

  // Real user apps: Samsung-store packages (10-char ids) plus the preinstalled streamers,
  // which the TV's local API knows by their store ids. getAppsInfo() returns ~470 entries;
  // everything else is firmware plumbing.
  STORE_PACKAGE: /^[A-Za-z0-9]{10}$/,
  // Q65B fork: also hides the 2022 Smart Hub "Pontus" package and the TV Plus privacy page.
  HIDDEN_APPS:
    /service|emanual|companion|dummy|widget|BlankDeck1|DclHome001|^2022ePop01\.|SmartTV\.Pontus|Privacy Settings/i,
  // com.samsung.tv.store first: on a Tizen 9 CU7000, org.volt.apps launches to a blank screen.
  STORE_APP_IDS: ["com.samsung.tv.store", "org.volt.apps"],
  HBBTV_APP_ID: "org.tizen.hbbtv",
  HBBTV_LINK_METADATA: "http://samsung.com/tv/metadata/hbbtv.link",

  FIREPLACE_ID: "__fire",
  FIREPLACE_VIDEO: "WuHSBSLK3_A",

  LONG_PRESS_MS: 600,
  SPEED: { MIN: 0.25, MAX: 3, STEP: 0.25 },
};
