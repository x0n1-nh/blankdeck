// Q65B fork: how an installed app looks, kept up to date when its custom icon changes.
import { useMemo } from "preact/hooks";

import type { AppPresentation, InstalledApp } from "../../contracts/launcher";
import { useStoreSelector } from "../../shared/hooks/useStore";
import type { HomeEnvironment } from "../types";

export const useAppPresentation = (env: HomeEnvironment, app: InstalledApp | undefined) => {
  const icon = useStoreSelector(env.settings, (settings) => (app ? settings.customIcons[app.id]?.uri : undefined));
  // `describe` reads the icon itself; it is listed so that a change describes the app again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo((): AppPresentation | undefined => (app ? env.describe(app) : undefined), [env, app, icon]);
};
