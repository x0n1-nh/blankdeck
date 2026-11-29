import type { RefObject } from "preact";

import type { BackgroundGraphics, BackgroundPreview } from "../contracts/backgrounds";
import type { HomeWatcherService } from "../contracts/homeWatcher";
import type { LearnIpControlResult } from "../contracts/ipControl";
import type {
  AppPresentation,
  BackgroundOption,
  ClockFormatter,
  ContinueSource,
  InputOption,
  InstalledApp,
  LauncherConfig,
  SettingsBridge,
} from "../contracts/launcher";
import type {
  CustomImage,
  DateFormat,
  SettingsPreferences,
  SettingsSnapshot,
  SettingsStore,
  SettingsValues,
  TemperatureUnit,
  Theme,
  TimeFormat,
  TimeZoneSource,
  WallpaperFit,
  WeatherLocation,
} from "../contracts/preferences";
import type { WeatherSnapshot } from "../contracts/status";
import type { LauncherUpdateNotice } from "../contracts/updates";
import type { WallpaperPlatform } from "../platform/tizen/createWallpaperPlatform";
import type { HomeLayoutChoice } from "../shared/homeLayout";
import type { MessageKey } from "../shared/i18n/catalogues";
import type { Navigation } from "../shared/navigation/createNavigation";
import type { MutableStore, Store } from "../shared/state/createStore";

import type { Category, SettingsDrawerState } from "./layout/categories";
import type { ColourChannel, ColourPickerDraft } from "./state/colourPicker";
export interface SettingsInventorySnapshot {
  readonly apps: readonly Readonly<InstalledApp>[];
  readonly continueMessage: MessageKey | "";
  readonly continueSources: readonly ContinueSource[];
  readonly inputs: readonly InputOption[];
}
export interface SettingsInventory extends Store<SettingsInventorySnapshot> {
  dispose(): void;
}
export interface SettingsServices {
  applyBackground(): void;
  applyCardSize(): void;
  applyClock(): void;
  applySpeed(speed: number): void;
  backgrounds: readonly BackgroundOption[];
  backgroundWebGL: BackgroundGraphics;
  canLearnIpControlInput(): boolean;
  clearHomeFocus(): void;
  clock: ClockFormatter;
  config: LauncherConfig;
  // Q65B fork: the dock of a new installation.
  defaultHome(): string[];
  describeApp(app: InstalledApp): AppPresentation;
  finishEditing(): void;
  learnIpControlInput(): Promise<LearnIpControlResult>;
  openStore(): void;
  previewBackground(preview: BackgroundPreview | null): void;
  searchLocations(query: string, done: (results: WeatherLocation[] | null) => void): () => void;
  useSamsungHome(): void;
  // Q65B fork: personal wallpapers (service + USB).
  wallpaper: WallpaperPlatform;
  // Q65B fork: the Watcher's off switch.
  watcher: Pick<HomeWatcherService, "readSwitch" | "setSwitch">;
  weather: Store<WeatherSnapshot>;
}
export interface SettingsActions {
  // Q65B fork: dock folders. addFolder returns the new folder's ID, or null when none can be added.
  addFolder(name: string): string | null;
  // Q65B fork: web links on the dock. addWebLink returns false when the URL is not http(s).
  addWebLink(name: string, url: string): boolean;
  adjustColour(channel: ColourChannel, direction: number): void;
  adjustGradientAngle(direction: number): void;
  // Q65B fork: personal wallpaper adjustments.
  adjustWallpaper(field: "wallpaperBlur" | "wallpaperBrightness", direction: number): void;
  clearCustomIcon(app: string): void;
  clearCustomImage(): void;
  closeColourPicker(apply: boolean): void;
  deleteFolder(id: string): void;
  openColourPicker(): void;
  openGradientPicker(): void;
  openStore(): void;
  removeWebLink(id: string): void;
  renameFolder(id: string, name: string): void;
  // Q65B fork: applies a validated backup in one change.
  replaceSettings(values: SettingsPreferences): void;
  resetDockLayout(): void;
  // Q65B fork: launcher defaults and the default dock; stored personal pictures are deleted.
  resetLauncher(): void;
  saveInputName(port: string, value: string): void;
  setBackground(background: string): void;
  setClockLayout(layout: "classic" | SettingsValues["aeroClockStyle"]): void;
  setContinueWatching(enabled: boolean): void;
  setContinueWatchingCoverArt(enabled: boolean): void;
  setContinueWatchingHeadingVisible(visible: boolean): void;
  // Q65B fork: custom app icons. Stored icons that no app uses any more are deleted.
  setCustomIcon(app: string, image: CustomImage): void;
  setCustomImage(image: CustomImage): void;
  setDateFormat(format: DateFormat): void;
  setDateVisible(visible: boolean): void;
  setDockPosition(position: SettingsValues["dockPosition"]): void;
  setDockSpacing(spacing: SettingsValues["dockSpacing"]): void;
  setDockTransparency(transparency: SettingsValues["dockTransparency"]): void;
  setGradientStop(stop: 0 | 1): void;
  setHdmiKeepVisible(port: string, keep: boolean): void;
  setHdmiVisibility(hide: boolean): void;
  setHomeCardColumns(columns: number): void;
  setHomeLayoutChoice(choice: HomeLayoutChoice): void;
  setInputsHeadingVisible(visible: boolean): void;
  setInputsRowVisible(visible: boolean): void;
  setLiveTvVisible(visible: boolean): void;
  setLocation(location: WeatherLocation | null): void;
  setLocationVisible(visible: boolean): void;
  setNetworkVisible(visible: boolean): void;
  setNumerals(numerals: "latn" | "arab"): void;
  setPerformanceMode(enabled: boolean): void;
  setSpeed(direction: number): void;
  setTempUnit(unit: TemperatureUnit): void;
  setTheme(theme: Theme): void;
  setTimeFormat(format: TimeFormat | "none"): void;
  setTimeVisible(visible: boolean): void;
  setTimeZone(source: TimeZoneSource): void;
  setWallpaperFit(fit: WallpaperFit): void;
  setWeatherPhoto(enabled: boolean): void;
  setWeatherVisible(visible: boolean): void;
  showApp(id: string): void;
  toggleApp(id: string): void;
  toggleContinueApp(id: string): void;
  useSamsungHome(): void;
}
export interface ViewState {
  readonly colourPicker: ColourPickerDraft | null;
  readonly mounted: boolean;
  readonly open: boolean;
  readonly openedAt: number;
}
export interface SettingsEnvironment {
  actions: SettingsActions;
  bridge: SettingsBridge;
  categoryContent: RefObject<HTMLDivElement>;
  categoryMenu: RefObject<HTMLDivElement>;
  categoryScroll: RefObject<HTMLDivElement>;
  drawer: MutableStore<SettingsDrawerState>;
  inventory: SettingsInventory;
  navigation: Navigation;
  panes: Map<Category, HTMLElement>;
  root: RefObject<HTMLDivElement>;
  services: SettingsServices;
  settings: SettingsStore;
  updates: LauncherUpdateNotice;
  view: MutableStore<ViewState>;
}
export interface SettingsSectionProps {
  actions: SettingsActions;
  settings: SettingsSnapshot;
}
