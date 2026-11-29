import type { HomeLayoutId } from "../../shared/homeLayout";

import { cinemaLayout } from "./CinemaLayout/CinemaLayout";
import type { HomeLayoutSectionsProps, HomeLayoutView } from "./types";

const FlowSections = ({ definition, sections }: HomeLayoutSectionsProps) => (
  <>{[...definition.main, ...definition.belowFold].map((section) => sections[section].content)}</>
);

const flowLayout: HomeLayoutView = { Sections: FlowSections, showProgrammeDetails: true };

const homeLayoutViews: Readonly<Record<HomeLayoutId, HomeLayoutView>> = {
  standard: flowLayout,
  vertical: flowLayout,
  minimal: flowLayout,
  cinema: cinemaLayout,
};

export const getHomeLayoutView = (id: HomeLayoutId): HomeLayoutView => homeLayoutViews[id];
