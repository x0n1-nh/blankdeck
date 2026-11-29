// Q65B fork: one small icon in a folder card's preview.
import { useMemo } from "preact/hooks";

import { parseDockEntry } from "../../../shared/dock/dockEntries";
import { useImageSequence } from "../../../shared/hooks/useImageSequence";
import { useStoreSelector } from "../../../shared/hooks/useStore";
import { Icon } from "../../../shared/icons/Icon/Icon";
import { useAppPresentation } from "../../hooks/useAppPresentation";
import type { HomeEnvironment } from "../../types";

import styles from "./DockEntryCard.module.css";
import { DOCK_ENTRY_ICONS } from "./dockEntryIcons";

const NO_ARTWORK: readonly string[] = [];

// The same images in the same order as the dock card and the folder tile, so an app looks alike everywhere; the
// title's first letter while none has loaded.
export const FolderPreviewItem = ({ env, id }: { env: HomeEnvironment; id: string }) => {
  const app = useStoreSelector(env.inventory, (inventory) => inventory.apps.find((item) => item.id === id));
  const presentation = useAppPresentation(env, app);
  const entry = parseDockEntry(env.runtime.config, id);
  const customIcon = useStoreSelector(env.settings, (settings) => (entry ? settings.customIcons[id]?.uri : undefined));
  const sources = useMemo(
    () => (customIcon ? [customIcon] : presentation?.artwork || NO_ARTWORK),
    [customIcon, presentation],
  );
  const image = useImageSequence(sources, true);
  // A dock entry that is not an app keeps its built-in icon until its own picture has loaded.
  const builtIn = entry && entry.kind !== "folder" ? DOCK_ENTRY_ICONS[entry.kind] : undefined;
  const icon = image.loaded ? undefined : builtIn;
  return (
    <span class={styles.previewItem} data-folder-preview-item>
      {icon ? <Icon icon={icon} class={styles.previewIcon} /> : null}
      {!builtIn && !image.loaded ? <span>{presentation?.title.charAt(0)}</span> : null}
      {image.src ? (
        <img
          key={image.src}
          ref={image.ref}
          class={styles.previewImage}
          alt=""
          src={image.src}
          style={{ display: image.loaded ? undefined : "none" }}
          onLoad={image.onLoad}
          onError={image.onError}
        />
      ) : null}
    </span>
  );
};
