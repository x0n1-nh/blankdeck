import type { AppPresentation, InstalledApp } from "../../contracts/launcher";

import type { ArtworkEnvironment } from "./appArtwork";
import { artworkSources, packageIcon } from "./appArtwork";
import { shortAppName } from "./appNames";

// `customIcon` is tried first; if it cannot be shown, the app's own artwork follows.
export const describeApp = (
  app: InstalledApp,
  environment: ArtworkEnvironment,
  customIcon?: string,
): AppPresentation => {
  const own = artworkSources(app, environment);
  return {
    title: shortAppName(app.name),
    artwork: customIcon ? [customIcon, ...own] : own,
    appIcon: packageIcon(app),
  };
};
