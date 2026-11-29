import { needsWebGL } from "../../contracts/backgrounds";
import type { WallpaperPlatform, WallpaperTizen } from "../../platform/tizen/createWallpaperPlatform";
import { createWallpaperPlatform } from "../../platform/tizen/createWallpaperPlatform";
import type { LauncherPlatform, LauncherRuntime } from "../../platform/tizen/launcherRuntime";
import { describeApp } from "../../shared/apps/appPresentation";
import type { SettingsServices } from "../types";

// All dependencies on unmigrated modules are kept at this boundary. Components
// receive data/commands; none can call the legacy tile DOM constructors.
export const createSettingsServices = (runtime: LauncherRuntime, platform: LauncherPlatform): SettingsServices => {
  const artworkEnvironment = { tv: !!runtime.tizen };
  let wallpaper: WallpaperPlatform | undefined;
  return {
    config: runtime.config,
    clock: runtime.clock,
    weather: runtime.weather,
    // Q65B fork: created on first use, so settings can be built without a TV runtime (tests, previews).
    get wallpaper() {
      wallpaper =
        wallpaper ||
        createWallpaperPlatform(
          {
            // The runtime types only the read-only filesystem calls; wallpapers also need copy and delete.
            AeroTizen: { tizen: runtime.tizen as unknown as WallpaperTizen | null | undefined },
            // Resolved on use, so settings can be created outside a browser (tests, previews).
            get XMLHttpRequest() {
              return window.XMLHttpRequest;
            },
            setTimeout: (callback, delay) => window.setTimeout(callback, delay),
          },
          runtime.config.SERVICE_URL,
        );
      return wallpaper;
    },
    backgrounds: platform.backgrounds.list.map((background) => ({
      ...background,
      preview: platform.backgrounds.preview(background),
      requiresWebGL: needsWebGL(background),
    })),
    backgroundWebGL: platform.backgrounds.webGL,
    describeApp: (app) => describeApp(app, artworkEnvironment, runtime.settings.getSnapshot().customIcons[app.id]?.uri),
    searchLocations: (query, done) => runtime.weather.searchLocations(query, done),
    watcher: {
      readSwitch: (done, failed) => runtime.homewatch.readSwitch(done, failed),
      setSwitch: (enabled, done, failed) => runtime.homewatch.setSwitch(enabled, done, failed),
    },
    applyBackground: () => runtime.applyBackground(),
    previewBackground: (preview) => platform.previewBackground(preview),
    applySpeed: (speed) => platform.backgrounds.setSpeed(speed),
    applyClock: () => runtime.clock.tick(),
    applyCardSize: () => runtime.homeScreen?.render(),
    openStore: () => runtime.apps.openStore(),
    useSamsungHome() {
      // Native navigation owns the acknowledged handoff, not physical HOME routing.
      // Keep the original escape available when that optional module is absent.
      if (runtime.homewatch.openSamsungHome) {
        runtime.homewatch.openSamsungHome();
      } else {
        runtime.homewatch.useSamsungHome();
      }
    },
    finishEditing() {
      runtime.homeScreen?.render();
    },
    defaultHome: () => runtime.apps.defaultHome(),
    clearHomeFocus: () => runtime.homeScreen?.blur(),
    canLearnIpControlInput: () => runtime.inputs.canLearnIpControlInput(),
    async learnIpControlInput() {
      const result = await runtime.inputs.learnIpControlInput();
      if (result.status === "added") {
        runtime.toast(runtime.translate("inputs.ipProbe.added", { port: result.port }));
      }
      return result;
    },
  };
};
