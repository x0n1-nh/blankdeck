import { render } from "preact";

import type { BackgroundGraphics, BackgroundPreview, BackgroundScene } from "../contracts/backgrounds";
import type { LauncherRuntime } from "../platform/tizen/launcherRuntime";
import { createStore } from "../shared/state/createStore";
import { isVideoWallpaper } from "../shared/wallpaper/wallpaperFiles";

import { BackgroundLayer } from "./BackgroundLayer/BackgroundLayer";
import { BackgroundSceneView } from "./BackgroundSceneView/BackgroundSceneView";
import type { BackgroundState } from "./createBackgrounds";
import { createBackgrounds } from "./createBackgrounds";
import { probeWebGL } from "./webglParticles";

// The key that keeps a drawn scene in place when it is applied again, or null to draw it anew. A video keeps its
// element, and so the TV's decoder, while only its brightness or fit changes.
const sceneKey = (scene: BackgroundScene) => {
  if (scene.image && isVideoWallpaper(scene.image.uri)) {
    return scene.image.uri;
  }
  return scene.anim === "stage" ? scene.id : null;
};

export const mountBackgrounds = (
  layer: HTMLElement,
  runtime: Pick<LauncherRuntime, "inputs" | "settings">,
  previous?: BackgroundState,
) => {
  let generation = 0;
  let previewBackground: BackgroundPreview | null = null;
  const status = createStore<boolean | undefined>(undefined);
  const cinemaBackdrop = createStore(false);
  const webGL: BackgroundGraphics = {
    getSnapshot: status.getSnapshot,
    subscribe: status.subscribe,
    check() {
      if (status.getSnapshot() === undefined) {
        status.set(probeWebGL(layer.ownerDocument));
      }
    },
  };
  const backgrounds = createBackgrounds({
    previous,
    webGL,
    renderState: (state) => {
      const scene = state?.current;
      render(
        state && (
          <BackgroundLayer cinemaBackdrop={cinemaBackdrop} state={state} document={layer.ownerDocument}>
            {scene && (
              <BackgroundSceneView
                key={sceneKey(scene) ?? generation++}
                scene={scene}
                speed={state.speed}
                webGL={webGL}
                reportWebGL={status.set}
                performanceMode={runtime.settings.getSnapshot().performanceMode}
              />
            )}
          </BackgroundLayer>
        ),
        layer,
      );
    },
  });
  const restoreWallpaper = () => {
    if (runtime.inputs.getSnapshot().playback !== "playing") {
      const settings = runtime.settings.getSnapshot();
      if (previewBackground?.kind === "solid") {
        backgrounds.bridge.apply("custom", settings.speed, previewBackground.colour);
      } else if (previewBackground?.kind === "gradient") {
        backgrounds.bridge.apply("custom-gradient", settings.speed, undefined, previewBackground.gradient);
      } else {
        backgrounds.bridge.apply(
          settings.background,
          settings.speed,
          settings.customColour,
          settings.customGradient,
          settings.customImage
            ? {
                uri: settings.customImage.uri,
                fit: settings.wallpaperFit,
                brightness: settings.wallpaperBrightness,
                blur: settings.wallpaperBlur,
              }
            : undefined,
        );
      }
    }
  };
  const apply = restoreWallpaper;
  return {
    ...backgrounds,
    apply,
    setCinemaBackdropVisible: cinemaBackdrop.set,
    previewBackground(preview: BackgroundPreview | null) {
      previewBackground = preview;
      apply();
    },
    dispose() {
      backgrounds.dispose();
    },
  };
};
