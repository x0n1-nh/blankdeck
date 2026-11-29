// Q65B fork: dock entries that are not installed apps.
// - PS5_ID: resolves at launch time to the HDMI source whose name matches PS5_LABEL
//   (CEC name, TV source name, or the name set in Settings › Inputs). No port number is assumed.
// - INPUT_ENTRY_PREFIX + "<TYPE>.<number>": a specific TV input, e.g. "__in.HDMI.2".
// - WEB_LINK_PREFIX + "<id>": a saved web link, opened in the Samsung browser.
import type { AppsConfig } from "../../contracts/apps";
import type { InputSource } from "../../contracts/launcher";
import type { AppFolder, WebLink } from "../../contracts/preferences";

import { folderIdOf, isOnHome } from "./folders";

export const DOCK_ADD_KEY = "dock-add";

type DockConfig = Pick<AppsConfig, "INPUT_ENTRY_PREFIX" | "PS5_ID" | "PS5_LABEL" | "WEB_LINK_PREFIX">;

export type DockEntry =
  | { readonly kind: "ps5" }
  | { readonly kind: "input"; readonly type: string; readonly number: number }
  | { readonly kind: "web"; readonly linkId: string }
  | { readonly kind: "folder"; readonly folderId: string };

export const parseDockEntry = (config: DockConfig, id: string): DockEntry | null => {
  if (id === config.PS5_ID) {
    return { kind: "ps5" };
  }
  const folderId = folderIdOf(id);
  if (folderId !== null) {
    return folderId ? { kind: "folder", folderId } : null;
  }
  if (id.startsWith(config.WEB_LINK_PREFIX)) {
    const linkId = id.slice(config.WEB_LINK_PREFIX.length);
    return linkId ? { kind: "web", linkId } : null;
  }
  if (id.startsWith(config.INPUT_ENTRY_PREFIX)) {
    const match = /^([A-Z0-9_]+)\.(\d{1,2})$/.exec(id.slice(config.INPUT_ENTRY_PREFIX.length));
    return match ? { kind: "input", type: match[1], number: Number(match[2]) } : null;
  }
  return null;
};

export const inputEntryId = (config: DockConfig, source: Pick<InputSource, "type" | "number">) =>
  config.INPUT_ENTRY_PREFIX + source.type + "." + (source.number ?? 0);

export const webLinkEntryId = (config: DockConfig, link: Pick<WebLink, "id">) => config.WEB_LINK_PREFIX + link.id;

export const findWebLink = (links: readonly WebLink[], entry: DockEntry | null) =>
  entry?.kind === "web" ? links.find((link) => link.id === entry.linkId) || null : null;

interface VisibilityState {
  readonly folders: readonly AppFolder[];
  readonly hiddenApps: readonly string[];
  readonly webLinks: readonly WebLink[];
}

// A dock entry stays visible while its target can exist: web links only while saved, folders while they exist.
export const isDockEntryVisible = (config: DockConfig, id: string, state: Omit<VisibilityState, "hiddenApps">) => {
  const entry = parseDockEntry(config, id);
  if (!entry) {
    return false;
  }
  if (entry.kind === "web") {
    return !!findWebLink(state.webLinks, entry);
  }
  return entry.kind !== "folder" || state.folders.some((folder) => folder.id === entry.folderId);
};

// The one filter for the dock, the controller's rows and an open folder: what is shown, in saved order.
// `appExists` reports whether an app ID belongs to an installed app (or the app list is still loading).
export const visibleDockEntries = (
  config: DockConfig,
  entries: readonly string[],
  state: VisibilityState,
  appExists: (id: string) => boolean,
) =>
  entries.filter((id) =>
    parseDockEntry(config, id)
      ? isDockEntryVisible(config, id, state)
      : !state.hiddenApps.includes(id) && appExists(id),
  );

export const findDockSource = (
  config: DockConfig,
  entry: DockEntry,
  sources: readonly InputSource[],
  label: (source: InputSource) => string,
): InputSource | null => {
  if (entry.kind === "input") {
    return sources.find((source) => source.type === entry.type && source.number === entry.number) || null;
  }
  if (entry.kind === "ps5") {
    const matches = sources.filter((source) => source.type === "HDMI" && config.PS5_LABEL.test(label(source)));
    return matches.find((source) => source.connected) || matches[0] || null;
  }
  return null;
};

export const createWebLinkId = (existing: readonly { readonly id: string }[]) => {
  const taken = new Set(existing.map((link) => link.id));
  let id = "";
  do {
    id = Math.floor(Math.random() * 0x7fffffff).toString(36);
  } while (!id || taken.has(id));
  return id;
};

// One-time dock updates for an existing, user-customised dock. Each revision runs once; a later removal
// by the user is respected because the saved revision stops it from running again.
// Revision 2: add Spotify after Prime Video (or before Internet, or at the end of the apps).
export const migrateDock = (
  config: Pick<AppsConfig, "BROWSER_APP_ID" | "SPOTIFY_APP_ID">,
  home: readonly string[],
  installed: readonly string[],
  revision: number,
  folders: readonly AppFolder[] = [],
): string[] | null => {
  if (revision >= 2) {
    return null;
  }
  const spotify = config.SPOTIFY_APP_ID;
  if (isOnHome({ home, folders }, spotify) || !installed.includes(spotify)) {
    return [...home];
  }
  const prime = home.indexOf("org.tizen.primevideo");
  const browser = home.indexOf(config.BROWSER_APP_ID);
  let at = home.length;
  if (prime >= 0) {
    at = prime + 1;
  } else if (browser >= 0) {
    at = browser;
  }
  return [...home.slice(0, at), spotify, ...home.slice(at)];
};
