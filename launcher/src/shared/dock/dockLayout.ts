// Q65B fork: how the Home dock looks. The defaults are the look the launcher had before these settings.
export const DOCK_SPACINGS = ["compact", "standard", "wide"] as const;
export const DOCK_TRANSPARENCIES = ["off", "medium", "high"] as const;
export const DOCK_POSITIONS = ["standard", "lower"] as const;

export type DockSpacing = (typeof DOCK_SPACINGS)[number];
export type DockTransparency = (typeof DOCK_TRANSPARENCIES)[number];
export type DockPosition = (typeof DOCK_POSITIONS)[number];

export interface DockLayout {
  readonly dockPosition: DockPosition;
  readonly dockSpacing: DockSpacing;
  readonly dockTransparency: DockTransparency;
}

export const DEFAULT_DOCK_LAYOUT: DockLayout = {
  dockPosition: "standard",
  dockSpacing: "standard",
  dockTransparency: "off",
};
