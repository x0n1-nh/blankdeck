import type { RefObject } from "preact";

import type { AppPresentation, ContinueItem, HomeBridge, InputSource, InstalledApp } from "../contracts/launcher";
import type { SettingsStore } from "../contracts/preferences";
import type { StatusStores } from "../contracts/status";
import type { LauncherUpdateNotice } from "../contracts/updates";
import type { LauncherRuntime } from "../platform/tizen/launcherRuntime";
import type { MessageKey } from "../shared/i18n/catalogues";
import type { MutableStore, Store } from "../shared/state/createStore";
export interface Inventory {
  readonly apps: readonly InstalledApp[];
  readonly inputs: readonly InputSource[];
  readonly items: readonly ContinueItem[];
  readonly ready: boolean;
}
export type Page = "home" | "apps";
export interface HomeMenuChoice {
  readonly action:
    "add" | "remove" | "move" | "hide" | "toFolder" | "outOfFolder" | "newFolder" | "intoFolder" | "rename" | "icon";
  // Q65B fork: a folder target shows the folder's own name in place of the label.
  readonly folder?: Readonly<{ id: string; name: string }>;
  readonly label: MessageKey;
}
export interface HomeState {
  readonly active: boolean;
  readonly appOffset: number;
  readonly appsEndOffset: number;
  readonly continueOffset: number;
  readonly draft: readonly string[] | null;
  // Q65B fork: the open dock folder.
  readonly folder: Readonly<{ id: string }> | null;
  // Q65B fork: `folder` is set for an entry in the open folder; `pick` lists folders to move the entry to.
  // Q65B fork: the entry being reordered inside the open folder.
  readonly folderMoving: string | null;
  readonly menu: Readonly<{ id: string; folder?: string; pick?: boolean }> | null;
  readonly moving: string | null;
  readonly page: Page;
  // Q65B fork: the All apps search in effect, and whether its box is open. Never saved.
  readonly query: string;
  // Q65B fork: the folder whose name is being edited.
  readonly rename: Readonly<{ id: string }> | null;
  readonly scroll: number;
  readonly searching: boolean;
  readonly selected: string;
}
export interface HomeEnvironment {
  activate(key: string): void;
  appItems: RefObject<HTMLDivElement>;
  // Q65B fork: All apps search box.
  applySearch(text: string): void;
  appViewport: RefObject<HTMLDivElement>;
  bridge: HomeBridge;
  choose(index: number): void;
  closeFolder(): void;
  // Q65B fork: folder rename box on Home.
  closeRename(): void;
  closeSearch(): void;
  continueItems: RefObject<HTMLDivElement>;
  continueViewport: RefObject<HTMLDivElement>;
  describe(app: InstalledApp): AppPresentation;
  dismiss(): void;
  endFolderMove(): void;
  inventory: Store<Inventory>;
  launchEntry(id: string): void;
  menuChoices(): readonly HomeMenuChoice[];
  // Moves the entry being reordered to the place of `target`.
  moveFolderItem(target: string): void;
  nodes: Map<string, HTMLElement>;
  // Q65B fork: long press on an entry inside the open folder.
  openFolderEntryMenu(id: string): void;
  renameFolder(name: string): void;
  rows: RefObject<HTMLElement>;
  runtime: LauncherRuntime;
  select(key: string): void;
  settings: SettingsStore;
  showMoveInstructions(): void;
  showPage(page: Page): void;
  state: MutableStore<HomeState>;
  status: StatusStores;
  updates: LauncherUpdateNotice;
  viewport: RefObject<HTMLDivElement>;
}
