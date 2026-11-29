// Q65B fork: icon and label inside a dock tile.
import type { LucideIcon } from "lucide-preact";
import type { ComponentChildren } from "preact";

import { Icon } from "../../../shared/icons/Icon/Icon";

import styles from "./DockEntryCard.module.css";

export const DockTile = ({
  icon,
  graphic,
  label,
  detail,
}: {
  icon: LucideIcon;
  // Replaces the icon (folder preview).
  graphic?: ComponentChildren;
  label: string;
  detail?: ComponentChildren;
}) => (
  <div class={styles.content}>
    {graphic || <Icon icon={icon} class={styles.icon} />}
    <span class={styles.label} dir="auto">
      {label}
    </span>
    {detail === undefined ? null : <span class={styles.detail}>{detail}</span>}
  </div>
);
