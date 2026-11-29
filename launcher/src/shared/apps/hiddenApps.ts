// Q65B fork: apps the owner hid from the launcher's own lists. Nothing is uninstalled or disabled.
import type { SettingsSnapshot } from "../../contracts/preferences";
import { isOnHome, withoutEntry } from "../dock/folders";

type HiddenState = Pick<SettingsSnapshot, "home" | "hiddenApps" | "folders">;

export const withoutHiddenApps = <T extends { readonly id: string }>(
  apps: readonly T[],
  hidden: readonly string[],
): readonly T[] => (hidden.length ? apps.filter((app) => !hidden.includes(app.id)) : apps);

// Hiding also takes the app out of the dock and its folder. Showing it again does not put it back.
export const hideAppPatch = (state: HiddenState, id: string) => ({
  hiddenApps: [...state.hiddenApps.filter((item) => item !== id), id],
  ...(isOnHome(state, id) ? withoutEntry(state, id) : {}),
});

export const showAppPatch = ({ hiddenApps }: Pick<HiddenState, "hiddenApps">, id: string) => ({
  hiddenApps: hiddenApps.filter((item) => item !== id),
});
