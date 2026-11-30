import { normalizeColour } from "../../backgrounds/colours";
import { normalizeGradient } from "../../backgrounds/gradients";
import type {
  CustomImage,
  SettingsDefaults,
  SettingsPreferences,
  WeatherLocation,
  WebLink,
} from "../../contracts/preferences";
import { DEFAULT_DOCK_LAYOUT, DOCK_POSITIONS, DOCK_SPACINGS, DOCK_TRANSPARENCIES } from "../../shared/dock/dockLayout";
import { normalizeFolders } from "../../shared/dock/folders";
import { SELECTABLE_HOME_LAYOUT_IDS } from "../../shared/homeLayout";
import { ICON_LIMITS, ICON_NAME } from "../../shared/wallpaper/iconFiles";

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const choice = <T extends string>(value: unknown, options: readonly T[], fallback: T): T =>
  options.includes(value as T) ? (value as T) : fallback;

const boolean = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
const text = (value: unknown, fallback: string) => (typeof value === "string" && value.trim() ? value : fallback);
const ids = (value: unknown, limit = Infinity): string[] =>
  Array.isArray(value)
    ? [
        ...new Set(value.filter((id): id is string => typeof id === "string" && /^[A-Za-z0-9_.-]{1,200}$/.test(id))),
      ].slice(0, limit)
    : [];
// One pass: copying the result for every entry would make a large dictionary take quadratic time.
// A key such as "__proto__" is defined as an ordinary own property, never assigned.
const dictionary = <T extends string | boolean>(value: unknown, kind: "string" | "boolean"): Record<string, T> => {
  const result: Record<string, T> = {};
  for (const [key, item] of Object.entries(record(value))) {
    if (typeof item === kind) {
      Object.defineProperty(result, key, { value: item, enumerable: true, writable: true, configurable: true });
    }
  }
  return result;
};

const location = (value: unknown): WeatherLocation | null => {
  const item = record(value);
  if (
    typeof item.name !== "string" ||
    !item.name.trim() ||
    typeof item.latitude !== "number" ||
    !Number.isFinite(item.latitude) ||
    Math.abs(item.latitude) > 90 ||
    typeof item.longitude !== "number" ||
    !Number.isFinite(item.longitude) ||
    Math.abs(item.longitude) > 180
  ) {
    return null;
  }
  return {
    name: item.name,
    latitude: item.latitude,
    longitude: item.longitude,
    ...(typeof item.label === "string" ? { label: item.label } : {}),
    ...(typeof item.country_code === "string" ? { country_code: item.country_code } : {}),
    ...(typeof item.timezone === "string" && item.timezone ? { timezone: item.timezone } : {}),
  };
};

// Q65B fork: only http(s) links with a short name; IDs stay within the saved-ID character set.
const MAX_WEB_LINKS = 24;
export const WEB_LINK_NAME_MAX_LENGTH = 24;
export const WEB_LINK_URL_MAX_LENGTH = 500;
export const normalizeWebUrl = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > WEB_LINK_URL_MAX_LENGTH || /\s/.test(trimmed)) {
    return null;
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : "https://" + trimmed;
  return /^https?:\/\/[^/?#\s]+\.[^/?#\s]+/i.test(withScheme) ? withScheme : null;
};
const webLinks = (value: unknown): WebLink[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  const seen = new Set<string>();
  return (value as unknown[]).reduce<WebLink[]>((links, entry) => {
    const item = record(entry);
    const url = normalizeWebUrl(item.url);
    const name = typeof item.name === "string" ? item.name.trim().slice(0, WEB_LINK_NAME_MAX_LENGTH).trim() : "";
    const id = typeof item.id === "string" && /^[a-z0-9]{1,16}$/.test(item.id) ? item.id : "";
    if (!url || !name || !id || seen.has(id) || links.length >= MAX_WEB_LINKS) {
      return links;
    }
    seen.add(id);
    return [...links, { id, name, url }];
  }, []);
};

// Q65B fork: far more than a TV holds; bounds what a damaged value can keep.
const MAX_HIDDEN_APPS = 1000;

// Q65B fork: personal wallpapers live in the app's private data folder with a fixed name pattern.
export const WALLPAPER_FILE = /^wallpaper-[0-9]{1,16}\.(jpg|png|mp4)$/;
export const WALLPAPER_FITS = ["cover", "contain", "fill", "center"] as const;
export const WALLPAPER_BRIGHTNESS = { MIN: 20, MAX: 100, STEP: 5 } as const;
export const WALLPAPER_BLUR = { MIN: 0, MAX: 24, STEP: 2 } as const;
export const CURRENT_DOCK_REVISION = 2;
const isStoredUri = (file: string, uri: unknown) =>
  typeof uri === "string" && /^file:\/\/\/[A-Za-z0-9_./-]+$/.test(uri) && uri.endsWith("/" + file);
const customImage = (value: unknown): CustomImage | null => {
  const item = record(value);
  if (typeof item.file !== "string" || !WALLPAPER_FILE.test(item.file) || typeof item.uri !== "string") {
    return null;
  }
  return isStoredUri(item.file, item.uri) ? { file: item.file, uri: item.uri } : null;
};
const customIcons = (value: unknown): Record<string, CustomImage> => {
  const result: Record<string, CustomImage> = {};
  const items = record(value);
  Object.keys(items)
    .slice(0, ICON_LIMITS.MAX_CUSTOM)
    .forEach((app) => {
      const { file, uri } = record(items[app]);
      if (app && app !== "__proto__" && typeof file === "string" && ICON_NAME.test(file) && isStoredUri(file, uri)) {
        result[app] = { file, uri: uri as string };
      }
    });
  return result;
};
const bounded = (value: unknown, range: { MIN: number; MAX: number }, fallback: number) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.round(Math.max(range.MIN, Math.min(range.MAX, value)))
    : fallback;

// Validate current-schema values before publishing a snapshot or writing storage.
export const normalizeSettings = (
  value: unknown,
  defaults: SettingsDefaults,
  locale: { timeFormat(): "12" | "24"; tempUnit(): "C" | "F" },
  speedRange: { MIN: number; MAX: number },
): SettingsPreferences => {
  const saved = record(value);
  const data = { ...defaults, ...saved };
  const columns = data.homeCardColumns;
  const home = data.home;
  const validHome = Array.isArray(home) ? ids(home) : defaults.home;
  const dock = normalizeFolders(data.folders, home === null ? null : validHome);
  return {
    home: dock.home,
    folders: dock.folders,
    theme: choice(
      data.theme,
      ["classic", "glass", "pop", "frost", "gloss", "amethyst", "mint", "halo"],
      defaults.theme,
    ),
    performanceMode: boolean(data.performanceMode, defaults.performanceMode),
    homeCardColumns:
      typeof columns === "number" && [3, 4, 5, 6, 7, 8].includes(columns) ? columns : defaults.homeCardColumns,
    homeAppLayout: choice(data.homeAppLayout, ["grid", "scroll"], defaults.homeAppLayout),
    homeLayout: choice(data.homeLayout, SELECTABLE_HOME_LAYOUT_IDS, "standard"),
    background: text(data.background, defaults.background),
    customColour: normalizeColour(data.customColour, defaults.customColour),
    customGradient: normalizeGradient(data.customGradient, defaults.customGradient),
    // Q65B fork: weather, weather wallpapers and Continue Watching are removed; never restored from storage.
    weatherPhoto: false,
    speed:
      typeof data.speed === "number" && Number.isFinite(data.speed)
        ? Math.max(speedRange.MIN, Math.min(speedRange.MAX, data.speed))
        : defaults.speed,
    showWeather: false,
    showTime: boolean(data.showTime, defaults.showTime),
    showDate: boolean(data.showDate, defaults.showDate),
    showNetwork: boolean(data.showNetwork, defaults.showNetwork),
    tempUnit: data.tempUnit === "C" || data.tempUnit === "F" ? data.tempUnit : defaults.tempUnit || locale.tempUnit(),
    timeZone: choice(data.timeZone, ["tv", "weather"] as const, defaults.timeZone),
    weatherLocation: location(data.weatherLocation),
    weatherShowLocation: boolean(data.weatherShowLocation, defaults.weatherShowLocation),
    dateFormat: choice(
      data.dateFormat,
      ["compact", "short", "long", "numeric-short", "numeric", "iso", "none"],
      defaults.dateFormat,
    ),
    language: text(data.language, defaults.language),
    numerals: choice(data.numerals, ["latn", "arab"], defaults.numerals),
    clockLayout: choice(data.clockLayout, ["classic", "custom"], defaults.clockLayout),
    aeroClockStyle: choice(data.aeroClockStyle, ["vertical", "horizontal", "minimal", "bold"], defaults.aeroClockStyle),
    timeFormat:
      data.timeFormat === "12" || data.timeFormat === "24"
        ? data.timeFormat
        : defaults.timeFormat || locale.timeFormat(),
    continueWatching: false,
    continueWatchingApps: ids(data.continueWatchingApps, 100),
    continueWatchingCoverArt: boolean(data.continueWatchingCoverArt, defaults.continueWatchingCoverArt),
    showContinueWatchingHeading: boolean(data.showContinueWatchingHeading, defaults.showContinueWatchingHeading),
    showInputsHeading: boolean(data.showInputsHeading, defaults.showInputsHeading),
    showInputsRow: boolean(data.showInputsRow, defaults.showInputsRow ?? false),
    showLiveTv: boolean(data.showLiveTv, defaults.showLiveTv),
    hideDisconnectedHdmi: boolean(data.hideDisconnectedHdmi, defaults.hideDisconnectedHdmi),
    hdmiKeepVisible: dictionary<boolean>(data.hdmiKeepVisible, "boolean"),
    inputNames: dictionary<string>(data.inputNames, "string"),
    webLinks: webLinks(data.webLinks),
    hiddenApps: ids(data.hiddenApps, MAX_HIDDEN_APPS),
    dockPosition: choice(data.dockPosition, DOCK_POSITIONS, DEFAULT_DOCK_LAYOUT.dockPosition),
    dockSpacing: choice(data.dockSpacing, DOCK_SPACINGS, DEFAULT_DOCK_LAYOUT.dockSpacing),
    dockTransparency: choice(data.dockTransparency, DOCK_TRANSPARENCIES, DEFAULT_DOCK_LAYOUT.dockTransparency),
    customImage: customImage(data.customImage),
    customIcons: customIcons(data.customIcons),
    wallpaperBrightness: bounded(data.wallpaperBrightness, WALLPAPER_BRIGHTNESS, defaults.wallpaperBrightness ?? 85),
    wallpaperBlur: bounded(data.wallpaperBlur, WALLPAPER_BLUR, defaults.wallpaperBlur ?? 0),
    wallpaperFit: choice(data.wallpaperFit, WALLPAPER_FITS, defaults.wallpaperFit ?? "cover"),
    wallpaperPrevious:
      typeof data.wallpaperPrevious === "string" && /^[a-z0-9-]{1,40}$/.test(data.wallpaperPrevious)
        ? data.wallpaperPrevious
        : "",
    dockRevision: bounded(data.dockRevision, { MIN: 0, MAX: 1000 }, defaults.dockRevision ?? 0),
  };
};
