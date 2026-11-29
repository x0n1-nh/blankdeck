import type { DockPosition, DockSpacing, DockTransparency } from "../shared/dock/dockLayout";
import type { HomeAppArrangement, HomeLayoutId } from "../shared/homeLayout";
import type { Store } from "../shared/state/createStore";

export type TimeFormat = "12" | "24";
export type TemperatureUnit = "C" | "F";
export type DateFormat = "compact" | "short" | "long" | "numeric-short" | "numeric" | "iso" | "none";
export type Theme = "classic" | "glass" | "pop" | "frost" | "gloss" | "amethyst" | "mint" | "halo";
// "tv" follows the TV clock. "weather" follows the weather location's time zone.
export type TimeZoneSource = "tv" | "weather";
export interface CustomGradient {
  readonly angle: number;
  readonly end: string;
  readonly start: string;
}
export interface WeatherLocation {
  readonly country_code?: string;
  readonly label?: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly name: string;
  readonly timezone?: string;
}
// Q65B fork: a personal wallpaper stored in the app's private folder on the TV.
export type WallpaperFit = "cover" | "contain" | "fill" | "center";
export interface CustomImage {
  readonly file: string;
  readonly uri: string;
}
// Q65B fork: a named group of dock entries, shown on the dock as one card (see shared/dock/folders.ts).
export interface AppFolder {
  readonly id: string;
  readonly items: readonly string[];
  readonly name: string;
}
// Q65B fork: a dock shortcut that opens a web page in the Samsung browser.
export interface WebLink {
  readonly id: string;
  readonly name: string;
  readonly url: string;
}
export interface SettingsValues {
  aeroClockStyle: "vertical" | "horizontal" | "minimal" | "bold";
  background: string;
  clockLayout: "classic" | "custom";
  continueWatching: boolean;
  continueWatchingApps: string[];
  continueWatchingCoverArt: boolean;
  customColour: string;
  customGradient: CustomGradient;
  // Q65B fork: pictures that replace the icons of apps, by app ID.
  customIcons: Record<string, CustomImage>;
  customImage: CustomImage | null;
  dateFormat: DateFormat;
  // Q65B fork: Home dock look (see shared/dock/dockLayout.ts).
  dockPosition: DockPosition;
  // Q65B fork: one-time dock updates already applied to an existing Home (see startLauncherBoot).
  dockRevision: number;
  dockSpacing: DockSpacing;
  dockTransparency: DockTransparency;
  folders: AppFolder[];
  hdmiKeepVisible: Record<string, boolean>;
  // Q65B fork: apps left out of All apps and the app picker.
  hiddenApps: string[];
  hideDisconnectedHdmi: boolean;
  home: string[];
  homeAppLayout: HomeAppArrangement;
  homeCardColumns: number;
  homeLayout: HomeLayoutId;
  inputNames: Record<string, string>;
  language: string;
  numerals: "latn" | "arab";
  performanceMode: boolean;
  showContinueWatchingHeading: boolean;
  showDate: boolean;
  showInputsHeading: boolean;
  // Q65B fork: the separate inputs row under the dock (off by default; inputs can be added to the dock).
  showInputsRow: boolean;
  showLiveTv: boolean;
  showNetwork: boolean;
  showTime: boolean;
  showWeather: boolean;
  speed: number;
  tempUnit: TemperatureUnit;
  theme: Theme;
  timeFormat: TimeFormat;
  timeZone: TimeZoneSource;
  wallpaperBlur: number;
  wallpaperBrightness: number;
  wallpaperFit: WallpaperFit;
  // Q65B fork: the wallpaper chosen before the personal image, restored by "Reset".
  wallpaperPrevious: string;
  weatherLocation: WeatherLocation | null;
  weatherPhoto: boolean;
  weatherShowLocation: boolean;
  webLinks: WebLink[];
}
export type SettingsSnapshot = Readonly<
  Omit<
    SettingsValues,
    | "home"
    | "hiddenApps"
    | "inputNames"
    | "weatherLocation"
    | "continueWatchingApps"
    | "hdmiKeepVisible"
    | "webLinks"
    | "folders"
    | "customImage"
    | "customIcons"
  >
> & {
  readonly home: readonly string[];
  readonly homeInitialized: boolean;
  readonly hiddenApps: readonly string[];
  readonly continueWatchingApps: readonly string[];
  readonly hdmiKeepVisible: Readonly<Record<string, boolean>>;
  readonly inputNames: Readonly<Record<string, string>>;
  readonly weatherLocation: Readonly<WeatherLocation> | null;
  readonly webLinks: readonly WebLink[];
  readonly folders: readonly AppFolder[];
  readonly customImage: Readonly<CustomImage> | null;
  readonly customIcons: Readonly<Record<string, Readonly<CustomImage>>>;
};
export type SettingsPreferences = Omit<SettingsValues, "home"> & { home: string[] | null };
export type SettingsDefaults = Omit<SettingsPreferences, "tempUnit" | "timeFormat"> & {
  tempUnit: TemperatureUnit | null;
  timeFormat: TimeFormat | null;
};
export interface SettingsStore extends Store<SettingsSnapshot> {
  // Q65B fork: validates values as saved ones are validated, without saving them.
  normalize(value: unknown): SettingsPreferences;
  update(patch: Partial<SettingsPreferences>): void;
}
export interface SettingsService extends SettingsStore {
  dispose(): void;
  load(): void;
}
