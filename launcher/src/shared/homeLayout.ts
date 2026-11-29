import type { MessageKey } from "./i18n/catalogues";

export type HomeSection = "apps" | "continueWatching" | "inputs";
export type HomeAppArrangement = "grid" | "scroll";

export interface HomeLayoutDefinition {
  readonly appArrangement: HomeAppArrangement | "column" | "preference";
  readonly belowFold: readonly HomeSection[];
  readonly dockInputsWhenSpaceAllows: boolean;
  readonly dockPosition: "lower" | "preference";
  readonly hintKey: MessageKey;
  readonly main: readonly HomeSection[];
  // The header's buttons and tabs show only while the focus is on them.
  readonly quietHeader: boolean;
  readonly scroll: "offset" | "native";
}

const homeLayouts = {
  standard: {
    appArrangement: "preference",
    belowFold: [],
    dockInputsWhenSpaceAllows: true,
    dockPosition: "preference",
    hintKey: "appearance.standardLayoutHint",
    main: ["apps", "continueWatching", "inputs"],
    quietHeader: false,
    scroll: "offset",
  },
  cinema: {
    appArrangement: "scroll",
    belowFold: ["apps", "inputs"],
    dockInputsWhenSpaceAllows: false,
    dockPosition: "preference",
    hintKey: "appearance.standardLayoutHint",
    main: ["continueWatching"],
    quietHeader: false,
    scroll: "native",
  },
  // Q65B fork: the dock as one column at the side.
  vertical: {
    appArrangement: "column",
    belowFold: [],
    dockInputsWhenSpaceAllows: false,
    dockPosition: "preference",
    hintKey: "appearance.verticalLayoutHint",
    main: ["apps", "inputs"],
    quietHeader: false,
    scroll: "offset",
  },
  // Q65B fork: one row of apps at the bottom and nothing else.
  minimal: {
    appArrangement: "scroll",
    belowFold: [],
    dockInputsWhenSpaceAllows: false,
    dockPosition: "lower",
    hintKey: "appearance.minimalLayoutHint",
    main: ["apps"],
    quietHeader: true,
    scroll: "offset",
  },
} as const satisfies Readonly<Record<string, HomeLayoutDefinition>>;

export type HomeLayoutId = keyof typeof homeLayouts;

export const DEFAULT_HOME_LAYOUT: HomeLayoutId = "standard";
export const HOME_LAYOUT_IDS: readonly HomeLayoutId[] = Object.keys(homeLayouts) as HomeLayoutId[];
// Q65B fork: Cinema needs Continue Watching, which is removed, so it cannot be chosen or restored.
export const SELECTABLE_HOME_LAYOUT_IDS: readonly HomeLayoutId[] = HOME_LAYOUT_IDS.filter((id) => id !== "cinema");

// Q65B fork: Settings offers one list. The standard layout appears as its two app arrangements; the saved settings
// keep their two fields, so backups are unchanged.
export type HomeLayoutChoice = HomeAppArrangement | "vertical" | "minimal";
export const HOME_LAYOUT_CHOICES = [
  { value: "grid", labelKey: "appearance.grid" },
  { value: "scroll", labelKey: "appearance.scroll" },
  { value: "vertical", labelKey: "appearance.verticalLayout" },
  { value: "minimal", labelKey: "appearance.minimalLayout" },
] as const satisfies readonly { readonly value: HomeLayoutChoice; readonly labelKey: MessageKey }[];

export const getHomeLayoutChoice = ({ homeLayout, homeAppLayout }: ArrangementSettings): HomeLayoutChoice =>
  homeLayout === "vertical" || homeLayout === "minimal" ? homeLayout : homeAppLayout;

export const homeLayoutChoicePatch = (choice: HomeLayoutChoice) =>
  choice === "grid" || choice === "scroll"
    ? { homeLayout: "standard" as const, homeAppLayout: choice }
    : { homeLayout: choice };

export const getHomeLayout = (id: HomeLayoutId): HomeLayoutDefinition => homeLayouts[id];

interface ArrangementSettings {
  readonly homeAppLayout: HomeAppArrangement;
  readonly homeLayout: HomeLayoutId;
}

export const getHomeAppArrangement = (settings: ArrangementSettings) => {
  const { appArrangement } = getHomeLayout(settings.homeLayout);
  return appArrangement === "preference" ? settings.homeAppLayout : appArrangement;
};

export const usesHomeAppRail = (settings: ArrangementSettings) => getHomeAppArrangement(settings) === "scroll";

// How many Home entries share a line; one step up or down moves this far.
export const getHomeLineLength = (settings: ArrangementSettings & { readonly homeCardColumns: number }) =>
  getHomeAppArrangement(settings) === "column" ? 1 : settings.homeCardColumns;
