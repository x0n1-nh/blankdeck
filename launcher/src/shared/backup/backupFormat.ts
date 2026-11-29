// Q65B fork: the settings backup file. Reading one is all or nothing: a file that validation would change in any
// way is refused, so a restore never applies part of it.
import type { SettingsPreferences, SettingsSnapshot } from "../../contracts/preferences";
import { DEFAULT_SETTINGS } from "../../services/preferences/defaults";
import { WALLPAPER_LIMITS } from "../wallpaper/wallpaperFiles";

export const BACKUP_FORMAT = "aerotizen-backup";
export const BACKUP_VERSION = 1;

const PERSONAL_BACKGROUND = "custom-image";
// customImage and customIcons name files on this TV; weatherLocation is private and its feature is off.
const LOCAL_SETTINGS: readonly string[] = ["customImage", "customIcons", "weatherLocation"];
// Without these a file would silently empty the dock, the folders or the web links.
const REQUIRED_SETTINGS = ["home", "folders", "webLinks"] as const;

export type BackupProblem = "malformed" | "foreign" | "version" | "unsupported" | "invalid" | "size";
export interface BackupSummary {
  readonly dock: number;
  readonly folders: number;
  readonly hidden: number;
  readonly links: number;
}
export type BackupResult =
  | { readonly ok: false; readonly problem: BackupProblem }
  | { readonly ok: true; readonly settings: SettingsPreferences; readonly summary: BackupSummary };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

// Equal as saved JSON: the order of object keys does not matter.
const sameValue = (left: unknown, right: unknown): boolean => {
  if (Array.isArray(left)) {
    return (
      Array.isArray(right) && left.length === right.length && left.every((item, index) => sameValue(item, right[index]))
    );
  }
  if (isRecord(left)) {
    const keys = Object.keys(left);
    return (
      isRecord(right) &&
      keys.length === Object.keys(right).length &&
      keys.every((key) => Object.prototype.hasOwnProperty.call(right, key) && sameValue(left[key], right[key]))
    );
  }
  return left === right;
};

// The file is sent and stored as UTF-8.
export const byteLength = (text: string) => encodeURIComponent(text).replace(/%[0-9A-F]{2}/g, "_").length;

export const createBackup = (snapshot: SettingsSnapshot, launcher: string, created: Date) => {
  const { homeInitialized, ...values } = snapshot;
  const settings: Record<string, unknown> = { ...values, home: homeInitialized ? values.home : null };
  LOCAL_SETTINGS.forEach((name) => delete settings[name]);
  return JSON.stringify({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    launcher,
    created: created.toISOString(),
    settings,
  });
};

export const readBackup = (
  text: string,
  current: SettingsSnapshot,
  normalize: (value: unknown) => SettingsPreferences,
): BackupResult => {
  const refuse = (problem: BackupProblem): BackupResult => ({ ok: false, problem });
  let file: unknown;
  try {
    // Measuring throws on a broken character.
    if (byteLength(text) > WALLPAPER_LIMITS.MAX_BACKUP_BYTES) {
      return refuse("size");
    }
    // Editors on a computer may add a byte order mark.
    file = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return refuse("malformed");
  }
  if (!isRecord(file) || file.format !== BACKUP_FORMAT) {
    return refuse("foreign");
  }
  if (file.version !== BACKUP_VERSION) {
    return refuse("version");
  }
  const saved = file.settings;
  if (!isRecord(saved)) {
    return refuse("invalid");
  }
  const names = Object.keys(saved);
  const known = Object.keys(DEFAULT_SETTINGS).filter((name) => !LOCAL_SETTINGS.includes(name));
  if (names.some((name) => !known.includes(name))) {
    return refuse("unsupported");
  }
  if (REQUIRED_SETTINGS.some((name) => !names.includes(name))) {
    return refuse("invalid");
  }
  const settings = normalize({
    ...saved,
    customImage: current.customImage,
    customIcons: current.customIcons,
    weatherLocation: current.weatherLocation,
  });
  const checked = settings as unknown as Record<string, unknown>;
  if (names.some((name) => !sameValue(saved[name], checked[name]))) {
    return refuse("invalid");
  }
  const picture =
    settings.background === PERSONAL_BACKGROUND && !settings.customImage
      ? { background: settings.wallpaperPrevious || DEFAULT_SETTINGS.background, wallpaperPrevious: "" }
      : {};
  return {
    ok: true,
    settings: { ...settings, ...picture },
    summary: {
      dock: settings.home ? settings.home.length : 0,
      folders: settings.folders.length,
      links: settings.webLinks.length,
      hidden: settings.hiddenApps.length,
    },
  };
};
