// Q65B fork: a non-app dock entry (PS5, HDMI input, web link) in the Settings › Apps grid.
import type { LucideIcon } from "lucide-preact";

import { AppCard } from "../../../../shared/components/AppCard/AppCard";
import { Icon } from "../../../../shared/icons/Icon/Icon";
import { SettingsControl } from "../../../components/SettingsControl/SettingsControl";

import styles from "./DockOption.module.css";

interface Props {
  focusKey?: string;
  icon: LucideIcon;
  id: string;
  label: string;
  onSelect(): void;
  selected: boolean;
}

export const DockOption = ({ focusKey, id, icon, label, selected, onSelect }: Props) => (
  <AppCard
    variant="favourite"
    selected={selected}
    renderControl={({ className, children }) => (
      <SettingsControl
        class={className + " " + styles.option}
        role="button"
        aria-pressed={selected}
        data-settings-card="favourite"
        focusKey={focusKey || "app:" + id}
        aria-label={label}
        onClick={onSelect}
      >
        {children}
      </SettingsControl>
    )}
  >
    <Icon icon={icon} class={styles.icon} />
    <div class={styles.label}>{label}</div>
  </AppCard>
);
