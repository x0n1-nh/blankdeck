// Q65B fork: a dock tile with the owner's own picture; the built-in tile shows until it loads or if it cannot.
import type { LucideIcon } from "lucide-preact";
import { useMemo } from "preact/hooks";

import { useImageSequence } from "../../../shared/hooks/useImageSequence";

import styles from "./DockEntryCard.module.css";
import { DockTile } from "./DockTile";

const NO_ARTWORK: readonly string[] = [];

export const DockTileArtwork = ({
  icon,
  label,
  customIcon,
  active = true,
}: {
  icon: LucideIcon;
  label: string;
  customIcon: string | undefined;
  active?: boolean;
}) => {
  const sources = useMemo(() => (customIcon ? [customIcon] : NO_ARTWORK), [customIcon]);
  const image = useImageSequence(sources, active);
  return (
    <>
      {image.loaded ? null : <DockTile icon={icon} label={label} />}
      {image.src ? (
        <img
          key={image.src}
          ref={image.ref}
          class={styles.customImage}
          data-dock-custom-icon
          alt=""
          src={image.src}
          style={{ display: image.loaded ? undefined : "none" }}
          onLoad={image.onLoad}
          onError={image.onError}
        />
      ) : null}
    </>
  );
};
