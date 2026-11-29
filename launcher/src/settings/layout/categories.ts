import { AppWindow, Archive, Cable, Clock, Image, Info, Languages, LayoutDashboard } from "lucide-preact";
export const categories = [
  { id: "appearance", title: "settings.appearance.title", hint: "settings.appearance.hint", icon: LayoutDashboard },
  { id: "apps", title: "settings.apps.title", hint: "settings.apps.hint", icon: AppWindow },
  { id: "wallpaper", title: "settings.wallpaper.title", hint: "settings.wallpaper.hint", icon: Image },
  { id: "status", title: "settings.status.title", hint: "settings.status.hint", icon: Clock },
  { id: "sources", title: "common.inputs", hint: "settings.sources.hint", icon: Cable },
  { id: "language", title: "settings.language.title", hint: "settings.language.hint", icon: Languages },
  { id: "data", title: "settings.data.title", hint: "settings.data.hint", icon: Archive },
  { id: "about", title: "settings.about.title", hint: "settings.about.hint", icon: Info },
] as const;
export type Category = (typeof categories)[number]["id"];
export interface SettingsDrawerState {
  category: Category;
  expanded: boolean;
  // The Home entry whose icon the Apps section offers to change; set when it is opened from that entry on Home.
  iconTarget?: string;
}

// Entering the section Settings was opened on keeps the app chosen on Home; another section starts without it.
export const enterSection = (state: SettingsDrawerState, category: Category): SettingsDrawerState =>
  category === state.category ? { ...state, expanded: true } : { category, expanded: true };
