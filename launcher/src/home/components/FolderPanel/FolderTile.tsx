// Q65B fork: one entry inside an open folder. Not registered with the Home rows; the panel owns its focus.
import { Tv } from "lucide-preact";

import { AppArtworkContent } from "../../../shared/components/AppArtworkContent/AppArtworkContent";
import { parseDockEntry } from "../../../shared/dock/dockEntries";
import { dockEntryLabel } from "../../../shared/dock/dockEntryLabel";
import { useImageSequence } from "../../../shared/hooks/useImageSequence";
import { useStoreSelector } from "../../../shared/hooks/useStore";
import { useTranslation } from "../../../shared/i18n/useTranslation";
import { useAppPresentation } from "../../hooks/useAppPresentation";
import type { HomeEnvironment } from "../../types";
import { DOCK_ENTRY_ICONS } from "../DockEntryCard/dockEntryIcons";
import { DockTile } from "../DockEntryCard/DockTile";
import { DockTileArtwork } from "../DockEntryCard/DockTileArtwork";

import styles from "./FolderPanel.module.css";

const NO_ARTWORK: readonly string[] = [];

export const FolderTile = ({
  env,
  id,
  focused,
  moving,
  onSelect,
}: {
  env: HomeEnvironment;
  id: string;
  focused: boolean;
  moving: boolean;
  onSelect(): void;
}) => {
  const { t } = useTranslation();
  const links = useStoreSelector(env.settings, (settings) => settings.webLinks);
  const inputNames = useStoreSelector(env.settings, (settings) => settings.inputNames);
  const app = useStoreSelector(env.inventory, (inventory) => inventory.apps.find((item) => item.id === id));
  const entry = parseDockEntry(env.runtime.config, id);
  const presentation = useAppPresentation(env, app);
  const artwork = useImageSequence(presentation?.artwork || NO_ARTWORK, true);
  const customIcon = useStoreSelector(env.settings, (settings) => settings.customIcons[id]?.uri);
  let content = <DockTile icon={Tv} label={id} />;
  let label = presentation?.title || id;
  if (entry && entry.kind !== "folder") {
    label = dockEntryLabel(entry, { inputNames, webLinks: links }, t);
    content = <DockTileArtwork icon={DOCK_ENTRY_ICONS[entry.kind]} label={label} customIcon={customIcon} />;
  } else if (presentation) {
    content = <AppArtworkContent presentation={presentation} artwork={artwork} />;
  }
  return (
    <div
      class={styles.tile}
      role="button"
      aria-label={label}
      title={label}
      data-focused={focused ? "true" : undefined}
      data-moving={moving ? "true" : undefined}
      onClick={onSelect}
    >
      {content}
    </div>
  );
};
