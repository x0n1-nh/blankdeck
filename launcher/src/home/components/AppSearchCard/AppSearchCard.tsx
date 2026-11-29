// Q65B fork: the Search tile on All apps. It shows the search in effect.
import { Search } from "lucide-preact";

import { AppCard } from "../../../shared/components/AppCard/AppCard";
import { useStoreSelector } from "../../../shared/hooks/useStore";
import { useTranslation } from "../../../shared/i18n/useTranslation";
import { APP_SEARCH_KEY } from "../../homeControls";
import type { HomeEnvironment } from "../../types";
import styles from "../DockEntryCard/DockEntryCard.module.css";
import { DockTile } from "../DockEntryCard/DockTile";
import { HomeControl } from "../HomeControl/HomeControl";

export const AppSearchCard = ({ env, registered }: { env: HomeEnvironment; registered: boolean }) => {
  const { t } = useTranslation();
  const query = useStoreSelector(env.state, (state) => state.query);
  const label = t("search.tile");
  return (
    <AppCard
      variant="home"
      active={registered}
      renderControl={({ className, children }) => (
        <HomeControl
          env={env}
          controlKey={APP_SEARCH_KEY}
          registered={registered}
          className={className + " " + styles.card}
          title={label}
        >
          {children}
        </HomeControl>
      )}
    >
      <DockTile icon={Search} label={label} detail={query ? <bdi>{query}</bdi> : undefined} />
    </AppCard>
  );
};
