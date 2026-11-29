// Q65B fork: the "+" tile at the end of the dock. It opens Settings › Apps.
import { Plus } from "lucide-preact";

import { AppCard } from "../../../shared/components/AppCard/AppCard";
import { DOCK_ADD_KEY } from "../../../shared/dock/dockEntries";
import { useTranslation } from "../../../shared/i18n/useTranslation";
import type { HomeEnvironment } from "../../types";
import styles from "../DockEntryCard/DockEntryCard.module.css";
import { DockTile } from "../DockEntryCard/DockTile";
import { HomeControl } from "../HomeControl/HomeControl";

export const DockAddCard = ({ env, registered }: { env: HomeEnvironment; registered: boolean }) => {
  const { t } = useTranslation();
  return (
    <AppCard
      variant="home"
      active={registered}
      renderControl={({ className, children }) => (
        <HomeControl
          env={env}
          controlKey={DOCK_ADD_KEY}
          registered={registered}
          className={className + " " + styles.card + " " + styles.add}
          title={t("dock.add")}
        >
          {children}
        </HomeControl>
      )}
    >
      <DockTile icon={Plus} label={t("dock.add")} />
    </AppCard>
  );
};
