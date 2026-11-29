// Q65B fork: the names of dock entries that are not installed apps or folders.
import type { MessageKey } from "../i18n/catalogues";

import type { DockEntry } from "./dockEntries";
import { findWebLink } from "./dockEntries";

interface NameSources {
  readonly inputNames: Readonly<Record<string, string>>;
  readonly webLinks: Parameters<typeof findWebLink>[0];
}

export const dockEntryLabel = (
  entry: Exclude<DockEntry, { readonly kind: "folder" }>,
  { inputNames, webLinks }: NameSources,
  t: (key: MessageKey) => string,
) => {
  if (entry.kind === "ps5") {
    return t("dock.ps5");
  }
  if (entry.kind === "web") {
    return findWebLink(webLinks, entry)?.name || t("dock.webLink");
  }
  const port = entry.type === "TV" ? "Live TV" : entry.type + " " + entry.number;
  return inputNames[port] || port;
};
