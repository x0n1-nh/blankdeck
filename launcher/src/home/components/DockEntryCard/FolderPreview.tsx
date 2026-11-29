// Q65B fork: small icons of a folder's first entries, shown on its dock card.
import type { HomeEnvironment } from "../../types";

import styles from "./DockEntryCard.module.css";
import { FolderPreviewItem } from "./FolderPreviewItem";

export const FOLDER_PREVIEW_ITEMS = 4;

export const FolderPreview = ({ env, items }: { env: HomeEnvironment; items: readonly string[] }) => (
  <div class={styles.preview} aria-hidden="true">
    {items.slice(0, FOLDER_PREVIEW_ITEMS).map((id) => (
      <FolderPreviewItem key={id} env={env} id={id} />
    ))}
  </div>
);
