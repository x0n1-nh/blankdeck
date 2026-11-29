import type { InstalledApp } from "../../../contracts/launcher";
import type { SettingsSnapshot } from "../../../contracts/preferences";
import { getAppGridColumns } from "../../../shared/apps/appCardSizes";
import { parseDockEntry } from "../../../shared/dock/dockEntries";
import { DEFAULT_DOCK_LAYOUT } from "../../../shared/dock/dockLayout";
import { isOnHome } from "../../../shared/dock/folders";
import { getHomeAppArrangement, usesHomeAppRail } from "../../../shared/homeLayout";
import { useStoreSelector } from "../../../shared/hooks/useStore";
import type { HomeEnvironment, Page } from "../../types";
import { AppCard } from "../AppCard";
import { AppSearchCard } from "../AppSearchCard/AppSearchCard";
import { AppStoreCard } from "../AppStoreCard/AppStoreCard";
import { DockAddCard } from "../DockAddCard/DockAddCard";
import { DockEntryCard } from "../DockEntryCard/DockEntryCard";
import { HorizontalScroller } from "../HorizontalScroller/HorizontalScroller";

import styles from "./AppGrid.module.css";

export const AppGrid = ({
  env,
  ids,
  apps,
  settings,
  page,
  shown,
  active,
  label,
}: {
  env: HomeEnvironment;
  ids: readonly string[];
  apps: readonly InstalledApp[];
  settings: SettingsSnapshot;
  page: Page;
  shown: boolean;
  active: boolean;
  label: string;
}) => {
  const appOffset = useStoreSelector(env.state, (state) => state.appOffset);
  const scroll = page === "home" && usesHomeAppRail(settings);
  const column = page === "home" && getHomeAppArrangement(settings) === "column";
  // Q65B fork: the dock look applies to Home only. A default adds no attribute, so its styles stay untouched.
  const spacing = page === "home" && settings.dockSpacing !== DEFAULT_DOCK_LAYOUT.dockSpacing;
  const transparency = page === "home" && settings.dockTransparency !== DEFAULT_DOCK_LAYOUT.dockTransparency;
  return (
    <HorizontalScroller
      id={shown ? "grid" : page + "-grid-parked"}
      label={label}
      enabled={scroll}
      visible={shown}
      trackClass={styles.grid}
      trackData={{
        "data-app-grid": "",
        "data-columns": getAppGridColumns(settings.homeCardColumns, page),
        "data-page": page,
        "data-expanded": settings.clockLayout === "custom" ? "true" : "false",
        "data-scroll": scroll ? "true" : "false",
        ...(column ? { "data-arrangement": "column" } : {}),
        ...(spacing ? { "data-spacing": settings.dockSpacing } : {}),
        ...(transparency ? { "data-transparency": settings.dockTransparency } : {}),
      }}
      trackRef={page === "home" ? env.appItems : undefined}
      viewportRef={page === "home" ? env.appViewport : undefined}
      offset={appOffset}
      onOffsetChange={(offset) => env.state.set({ ...env.state.getSnapshot(), appOffset: offset })}
    >
      {page === "apps" && <AppStoreCard env={env} registered={shown} />}
      {page === "apps" && <AppSearchCard env={env} registered={shown} />}
      {ids.map((id) => {
        if (parseDockEntry(env.runtime.config, id)) {
          return <DockEntryCard key={id} env={env} id={id} registered={shown} />;
        }
        const app = apps.find((app) => app.id === id) || { id, name: id, icon: "" };
        return (
          <AppCard
            key={id}
            env={env}
            app={app}
            active={active && shown}
            onHome={
              page === "apps"
                ? isOnHome({ home: settings.homeInitialized ? settings.home : [], folders: settings.folders }, id)
                : undefined
            }
          />
        );
      })}
      {page === "home" && <DockAddCard env={env} registered={shown} />}
    </HorizontalScroller>
  );
};
