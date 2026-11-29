// Q65B fork: dock tiles for entries that are not installed apps (PS5/HDMI inputs, web links).
import type { LucideIcon } from "lucide-preact";
import { Folder, Tv } from "lucide-preact";
import { memo } from "preact/compat";

import type { AppFolder } from "../../../contracts/preferences";
import { parseDockEntry, visibleDockEntries } from "../../../shared/dock/dockEntries";
import { dockEntryLabel } from "../../../shared/dock/dockEntryLabel";
import { findFolder } from "../../../shared/dock/folders";
import { useStore, useStoreSelector } from "../../../shared/hooks/useStore";
import { useTranslation } from "../../../shared/i18n/useTranslation";
import type { HomeEnvironment } from "../../types";
import { HomeAppCard } from "../HomeAppCard/HomeAppCard";

import styles from "./DockEntryCard.module.css";
import { DOCK_ENTRY_ICONS } from "./dockEntryIcons";
import { DockTile } from "./DockTile";
import { DockTileArtwork } from "./DockTileArtwork";
import { FolderPreview } from "./FolderPreview";

// Only folder cards follow the app list: they show the entries the open folder would show.
const useFolderEntries = (env: HomeEnvironment, folder: AppFolder) => {
  const settings = useStore(env.settings);
  const { apps, ready } = useStore(env.inventory);
  return visibleDockEntries(
    env.runtime.config,
    folder.items,
    settings,
    (app) => !ready || apps.some((item) => item.id === app),
  );
};

// A folder with nothing to show keeps the folder icon.
const FolderTileContent = ({ env, folder, label }: { env: HomeEnvironment; folder: AppFolder; label: string }) => {
  const items = useFolderEntries(env, folder);
  return (
    <DockTile
      icon={Folder}
      graphic={items.length ? <FolderPreview env={env} items={items} /> : undefined}
      label={label}
      detail={<>{items.length}</>}
    />
  );
};

export const DockEntryCard = memo(
  ({ env, id, registered }: { env: HomeEnvironment; id: string; registered: boolean }) => {
    const { t } = useTranslation();
    const links = useStoreSelector(env.settings, (settings) => settings.webLinks);
    const inputNames = useStoreSelector(env.settings, (settings) => settings.inputNames);
    const entry = parseDockEntry(env.runtime.config, id);
    const folders = useStoreSelector(env.settings, (settings) => settings.folders);
    const folder = entry?.kind === "folder" ? findFolder(folders, entry.folderId) : null;
    const customIcon = useStoreSelector(env.settings, (settings) => settings.customIcons[id]?.uri);
    let icon: LucideIcon = Tv;
    let label = id;
    if (entry?.kind === "folder") {
      icon = Folder;
      label = folder?.name || t("folders.untitled");
    } else if (entry) {
      icon = DOCK_ENTRY_ICONS[entry.kind];
      label = dockEntryLabel(entry, { inputNames, webLinks: links }, t);
    }
    return (
      <HomeAppCard env={env} id={id} registered={registered} className={styles.card} title={label}>
        {folder ? (
          <FolderTileContent env={env} folder={folder} label={label} />
        ) : (
          <DockTileArtwork icon={icon} label={label} customIcon={customIcon} active={registered} />
        )}
      </HomeAppCard>
    );
  },
);
