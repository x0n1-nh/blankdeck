import { memo } from "preact/compat";

import type { AppPresentation, InstalledApp } from "../../contracts/launcher";
import { useAppPresentation } from "../hooks/useAppPresentation";
import type { HomeEnvironment } from "../types";

import { HomeAppCard } from "./HomeAppCard/HomeAppCard";

export const AppCard = memo(
  ({ env, app, active, onHome }: { env: HomeEnvironment; app: InstalledApp; active: boolean; onHome?: boolean }) => {
    // Always defined for an app.
    const presentation = useAppPresentation(env, app) as AppPresentation;
    return (
      <HomeAppCard
        env={env}
        id={app.id}
        registered={active}
        title={presentation.title}
        presentation={presentation}
        selected={onHome}
      />
    );
  },
);
