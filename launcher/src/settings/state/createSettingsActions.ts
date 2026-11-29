import { colourToChannels, normalizeColour } from "../../backgrounds/colours";
import { normalizeGradient } from "../../backgrounds/gradients";
import type { SettingsPreferences, SettingsStore, SettingsValues } from "../../contracts/preferences";
import { DEFAULT_SETTINGS } from "../../services/preferences/defaults";
import {
  CURRENT_DOCK_REVISION,
  normalizeWebUrl,
  WALLPAPER_BLUR,
  WALLPAPER_BRIGHTNESS,
  WEB_LINK_NAME_MAX_LENGTH,
} from "../../services/preferences/normalizeSettings";
import { showAppPatch } from "../../shared/apps/hiddenApps";
import { createWebLinkId, webLinkEntryId } from "../../shared/dock/dockEntries";
import { DEFAULT_DOCK_LAYOUT } from "../../shared/dock/dockLayout";
import {
  cleanFolderName,
  deleteFolderPatch,
  folderEntryId,
  isOnHome,
  MAX_FOLDERS,
  withoutEntry,
} from "../../shared/dock/folders";
import { homeLayoutChoicePatch } from "../../shared/homeLayout";
import type { MutableStore } from "../../shared/state/createStore";
import type { SettingsActions, SettingsServices, ViewState } from "../types";

import { adjustDraftColour, draftBackground } from "./colourPicker";

const hostName = (url: string) =>
  url
    .replace(/^https?:\/\//i, "")
    .split(/[/?#]/)[0]
    .replace(/^www\./i, "");

export const createSettingsActions = (
  settings: SettingsStore,
  services: SettingsServices,
  view: MutableStore<ViewState>,
  transaction: (action: () => void) => void,
): SettingsActions => {
  const commit = (patch: Partial<SettingsValues>, after?: () => void) =>
    transaction(() => {
      settings.update(patch);
      after?.();
    });
  const commitIcons = (customIcons: SettingsValues["customIcons"]) => {
    const files = (icons: SettingsValues["customIcons"]) => Object.keys(icons).map((app) => icons[app].file);
    const before = files(settings.getSnapshot().customIcons);
    commit({ customIcons });
    // Only the files just replaced: another icon may be arriving at this moment.
    const kept = files(customIcons);
    before.filter((file) => !kept.includes(file)).forEach((file) => services.wallpaper.removeFile(file));
  };
  // A web link can disappear with a restore, or while its picture is still arriving: its icon goes with it.
  const dropOrphanedIcons = () => {
    const { customIcons, webLinks } = settings.getSnapshot();
    const links = webLinks.map((link) => webLinkEntryId(services.config, link));
    const orphaned = Object.keys(customIcons).filter(
      (app) => app.startsWith(services.config.WEB_LINK_PREFIX) && !links.includes(app),
    );
    if (orphaned.length) {
      const kept = { ...customIcons };
      orphaned.forEach((app) => delete kept[app]);
      commitIcons(kept);
    }
  };
  // A restore or reset can change everything at once.
  const replace = ({ home, dockRevision, ...values }: SettingsPreferences) => {
    // A dock that was never set up gets the default one now, as at first start.
    const dock = home ? { home, dockRevision } : { home: services.defaultHome(), dockRevision: CURRENT_DOCK_REVISION };
    commit({ ...values, ...dock }, () => {
      services.applyBackground();
      services.applyClock();
      services.applySpeed(values.speed);
      services.applyCardSize();
    });
    dropOrphanedIcons();
  };
  return {
    replaceSettings: replace,
    resetLauncher() {
      // Also closes an import and cancels a download, so nothing brings a picture back.
      services.wallpaper.call("delete", {}, (state) => {
        if (!state) {
          services.wallpaper.removeFiles();
        }
      });
      replace({ ...settings.normalize({}), home: null });
      services.wallpaper.removeIcons();
    },
    openColourPicker() {
      const hex = normalizeColour(settings.getSnapshot().customColour);
      transaction(() =>
        view.set({
          ...view.getSnapshot(),
          colourPicker: { kind: "solid", colour: colourToChannels(hex) },
        }),
      );
    },
    openGradientPicker() {
      const gradient = normalizeGradient(settings.getSnapshot().customGradient);
      transaction(() =>
        view.set({
          ...view.getSnapshot(),
          colourPicker: {
            kind: "gradient",
            colours: [colourToChannels(gradient.start), colourToChannels(gradient.end)],
            activeStop: 0,
            angle: gradient.angle,
          },
        }),
      );
    },
    setGradientStop(stop) {
      const current = view.getSnapshot();
      const draft = current.colourPicker;
      if (draft?.kind === "gradient") {
        transaction(() => view.set({ ...current, colourPicker: { ...draft, activeStop: stop } }));
      }
    },
    adjustGradientAngle(direction) {
      const current = view.getSnapshot();
      const draft = current.colourPicker;
      if (draft?.kind === "gradient") {
        const angle = (((draft.angle + direction) % 360) + 360) % 360;
        transaction(() => view.set({ ...current, colourPicker: { ...draft, angle } }));
      }
    },
    adjustColour(channel, direction) {
      const current = view.getSnapshot();
      const colour = current.colourPicker;
      if (colour) {
        transaction(() => view.set({ ...current, colourPicker: adjustDraftColour(colour, channel, direction) }));
      }
    },
    closeColourPicker(apply) {
      const colour = view.getSnapshot().colourPicker;
      if (!colour) {
        return;
      }
      transaction(() => {
        if (apply) {
          const preview = draftBackground(colour);
          const patch: Partial<SettingsValues> =
            preview.kind === "solid"
              ? { background: "custom", customColour: preview.colour, weatherPhoto: false }
              : { background: "custom-gradient", customGradient: preview.gradient, weatherPhoto: false };
          commit(patch, () => {
            services.applyBackground();
          });
        }
        view.set({ ...view.getSnapshot(), colourPicker: null });
      });
    },
    setTheme: (theme) => commit({ theme }),
    setPerformanceMode: (performanceMode) => commit({ performanceMode }, services.applyBackground),
    setWeatherPhoto: (weatherPhoto) => commit({ weatherPhoto }, services.applyBackground),
    setContinueWatching: (continueWatching) => commit({ continueWatching }),
    setContinueWatchingCoverArt: (continueWatchingCoverArt) => commit({ continueWatchingCoverArt }),
    setContinueWatchingHeadingVisible: (showContinueWatchingHeading) => commit({ showContinueWatchingHeading }),
    toggleContinueApp(id) {
      const selected = settings.getSnapshot().continueWatchingApps;
      commit({
        continueWatchingApps: selected.includes(id) ? selected.filter((app) => app !== id) : [...selected, id],
      });
    },
    setBackground: (background) => commit({ background, weatherPhoto: false }, services.applyBackground),
    setWeatherVisible: (showWeather) => commit({ showWeather }),
    setLocationVisible: (weatherShowLocation) => commit({ weatherShowLocation }),
    setTempUnit: (tempUnit) => commit({ tempUnit }),
    setClockLayout: (layout) =>
      commit(
        layout === "classic" ? { clockLayout: "classic" } : { clockLayout: "custom", aeroClockStyle: layout },
        services.applyClock,
      ),
    setDateFormat: (dateFormat) => commit({ dateFormat }, services.applyClock),
    setDateVisible(showDate) {
      const { dateFormat } = settings.getSnapshot();
      commit(
        { showDate, dateFormat: showDate && dateFormat === "none" ? DEFAULT_SETTINGS.dateFormat : dateFormat },
        services.applyClock,
      );
    },
    setNumerals: (numerals) => commit({ numerals }, services.applyClock),
    setNetworkVisible: (showNetwork) => commit({ showNetwork }),
    setInputsHeadingVisible: (showInputsHeading) => commit({ showInputsHeading }),
    setInputsRowVisible: (showInputsRow) => commit({ showInputsRow }),
    setLiveTvVisible: (showLiveTv) => commit({ showLiveTv }),
    setHomeCardColumns: (homeCardColumns) => commit({ homeCardColumns }, services.applyCardSize),
    setHomeLayoutChoice: (choice) => commit(homeLayoutChoicePatch(choice), services.applyCardSize),
    setDockSpacing: (dockSpacing) => commit({ dockSpacing }, services.applyCardSize),
    setDockTransparency: (dockTransparency) => commit({ dockTransparency }),
    setDockPosition: (dockPosition) => commit({ dockPosition }, services.applyCardSize),
    resetDockLayout: () => commit(DEFAULT_DOCK_LAYOUT, services.applyCardSize),
    setHdmiVisibility: (hideDisconnectedHdmi) => commit({ hideDisconnectedHdmi }),
    setHdmiKeepVisible: (port, keep) =>
      commit({ hdmiKeepVisible: { ...settings.getSnapshot().hdmiKeepVisible, [port]: keep } }),
    setTimeFormat: (format) =>
      commit(format === "none" ? { showTime: false } : { showTime: true, timeFormat: format }, services.applyClock),
    setTimeVisible: (showTime) => commit({ showTime }, services.applyClock),
    setTimeZone: (timeZone) => commit({ timeZone }, services.applyClock),
    setLocation: (weatherLocation) => commit({ weatherLocation }),
    setSpeed(direction) {
      const { MIN, MAX, STEP } = services.config.SPEED;
      const speed =
        Math.round(Math.max(MIN, Math.min(MAX, settings.getSnapshot().speed + direction * STEP)) * 100) / 100;
      commit({ speed }, () => services.applySpeed(speed));
    },
    saveInputName(port, value) {
      if ((settings.getSnapshot().inputNames[port] || "") === value) {
        return;
      }
      const { [port]: previousName, ...otherNames } = settings.getSnapshot().inputNames;
      const inputNames = value ? { ...otherNames, [port]: value } : otherNames;
      commit({ inputNames });
    },
    addWebLink(name, url) {
      const target = normalizeWebUrl(url);
      const label = name.trim().slice(0, WEB_LINK_NAME_MAX_LENGTH);
      if (!target) {
        return false;
      }
      const { home, webLinks } = settings.getSnapshot();
      const link = { id: createWebLinkId(webLinks), name: label || hostName(target), url: target };
      commit({ webLinks: [...webLinks, link], home: [...home, webLinkEntryId(services.config, link)] });
      return true;
    },
    removeWebLink(id) {
      const snapshot = settings.getSnapshot();
      const entry = webLinkEntryId(services.config, { id });
      commit({ webLinks: snapshot.webLinks.filter((link) => link.id !== id), ...withoutEntry(snapshot, entry) });
      dropOrphanedIcons();
    },
    setCustomIcon(app, image) {
      commitIcons({ ...settings.getSnapshot().customIcons, [app]: image });
      dropOrphanedIcons();
    },
    clearCustomIcon(app) {
      const icons = { ...settings.getSnapshot().customIcons };
      delete icons[app];
      commitIcons(icons);
    },
    setCustomImage(image) {
      const { background, wallpaperPrevious } = settings.getSnapshot();
      commit(
        {
          customImage: image,
          background: "custom-image",
          weatherPhoto: false,
          wallpaperPrevious: background === "custom-image" ? wallpaperPrevious : background,
        },
        services.applyBackground,
      );
    },
    clearCustomImage() {
      const previous = settings.getSnapshot().wallpaperPrevious;
      commit(
        { customImage: null, background: previous || DEFAULT_SETTINGS.background, wallpaperPrevious: "" },
        services.applyBackground,
      );
    },
    adjustWallpaper(field, direction) {
      const range = field === "wallpaperBlur" ? WALLPAPER_BLUR : WALLPAPER_BRIGHTNESS;
      const value = settings.getSnapshot()[field] + Math.sign(direction) * range.STEP;
      commit({ [field]: Math.max(range.MIN, Math.min(range.MAX, value)) }, services.applyBackground);
    },
    setWallpaperFit(wallpaperFit) {
      commit({ wallpaperFit }, services.applyBackground);
    },
    toggleApp(id) {
      const snapshot = settings.getSnapshot();
      commit(isOnHome(snapshot, id) ? withoutEntry(snapshot, id) : { home: [...snapshot.home, id] });
    },
    // Q65B fork: dock folders. A folder is created only on a dock that is set up.
    addFolder(name) {
      const snapshot = settings.getSnapshot();
      if (!snapshot.homeInitialized || snapshot.folders.length >= MAX_FOLDERS) {
        return null;
      }
      const id = createWebLinkId(snapshot.folders);
      commit({
        folders: [...snapshot.folders, { id, name: cleanFolderName(name), items: [] }],
        home: [...snapshot.home, folderEntryId(id)],
      });
      return id;
    },
    renameFolder(id, name) {
      const { folders } = settings.getSnapshot();
      commit({
        folders: folders.map((folder) => (folder.id === id ? { ...folder, name: cleanFolderName(name) } : folder)),
      });
    },
    deleteFolder(id) {
      commit(deleteFolderPatch(settings.getSnapshot(), id));
    },
    showApp(id) {
      commit(showAppPatch(settings.getSnapshot(), id));
    },
    openStore: services.openStore,
    useSamsungHome: services.useSamsungHome,
  };
};
