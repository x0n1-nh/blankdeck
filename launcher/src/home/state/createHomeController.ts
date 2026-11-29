import { getAppGridColumns } from "../../shared/apps/appCardSizes";
import { APP_SEARCH_MAX_LENGTH, searchApps } from "../../shared/apps/appSearch";
import { hideAppPatch, withoutHiddenApps } from "../../shared/apps/hiddenApps";
import {
  createWebLinkId,
  DOCK_ADD_KEY,
  findDockSource,
  findWebLink,
  parseDockEntry,
  visibleDockEntries,
} from "../../shared/dock/dockEntries";
import {
  cleanFolderName,
  deleteFolderPatch,
  findFolder,
  folderEntryId,
  folderIdOf,
  isOnHome,
  MAX_FOLDER_ITEMS,
  MAX_FOLDERS,
  moveToFolderPatch,
  newFolderPatch,
  nextFolderName,
  reorderFolderPatch,
  toggleFolderItemPatch,
  withoutEntry,
} from "../../shared/dock/folders";
import { getHomeAppArrangement, getHomeLayout, getHomeLineLength, usesHomeAppRail } from "../../shared/homeLayout";
import { createInputScope } from "../../shared/input/createInputScope";
import { focusControl } from "../../shared/navigation/focusControl";
import { createStore } from "../../shared/state/createStore";
import { ADD_APPS_KEY, APP_SEARCH_KEY, HEADER_KEYS } from "../homeControls";
import type { HomeEnvironment, HomeMenuChoice, HomeState, Page } from "../types";

import { revealHorizontalItem } from "./horizontalScroll";

// Reserve 16px for the focus outline beyond the 112px top and 80px bottom fades.
const TOP_SCROLL_CLEARANCE = 128;
const BOTTOM_SCROLL_CLEARANCE = 96;
const APPS_END_CLEARANCE = 16;
// Q65B fork: a folder card can be renamed from Home.
const FOLDER_CARD_MENU_CHOICES = [
  { action: "move", label: "home.move" },
  { action: "rename", label: "home.renameFolder" },
  { action: "remove", label: "home.removeFromHome" },
] as const;
// Q65B fork: a dock entry that is not a folder card can also go into a folder.
const HOME_ENTRY_MENU_CHOICES = [
  { action: "move", label: "home.move" },
  { action: "toFolder", label: "home.moveToFolder" },
  { action: "remove", label: "home.removeFromHome" },
] as const;
const FOLDER_ENTRY_MENU_CHOICES = [
  { action: "move", label: "home.move" },
  { action: "outOfFolder", label: "home.moveOutOfFolder" },
  { action: "toFolder", label: "home.moveToFolder" },
  { action: "remove", label: "home.removeFromHome" },
] as const;
// Q65B fork: an app, PS5, an input or a web link can be given another icon.
const ICON_CHOICE = { action: "icon", label: "home.changeIcon" } as const;
const NEW_FOLDER_CHOICE = { action: "newFolder", label: "home.newFolder" } as const;
const APP_MENU_CHOICES = {
  add: { action: "add", label: "home.addToHome" },
  remove: { action: "remove", label: "home.removeFromHome" },
  hide: { action: "hide", label: "home.hideApp" },
} as const;

type Rows = readonly (readonly string[])[];

const getSelectedKey = (rows: Rows, selected: string, started: boolean) => {
  const first = rows[1]?.[0];
  if (!started && first) {
    return first;
  }
  if (rows.some((row) => row.includes(selected))) {
    return selected;
  }
  return first || "home-tab";
};

const getScrollOffset = ({
  selected,
  rows,
  previous,
  top,
  bottom,
  origin,
  limit,
}: {
  selected: string;
  rows: Rows;
  previous: number;
  top: number;
  bottom: number;
  origin: number;
  limit: number;
}) => {
  if (rows[0].includes(selected) || rows[1]?.includes(selected)) {
    return 0;
  }
  if (bottom - previous > limit) {
    return bottom - limit;
  }
  if (top - previous < origin + TOP_SCROLL_CLEARANCE) {
    return Math.max(0, top - origin - TOP_SCROLL_CLEARANCE);
  }
  return previous;
};

const moveItem = (items: readonly string[], from: number, to: number, item: string) => {
  const remaining = items.filter((_, index) => index !== from);
  return [...remaining.slice(0, to), item, ...remaining.slice(to)];
};

const getVerticalColumn = ({
  rows,
  row,
  target,
  selected,
  page,
  nodes,
  getViewport,
}: {
  rows: Rows;
  row: number;
  target: number;
  selected: string;
  page: Page;
  nodes: ReadonlyMap<string, HTMLElement>;
  getViewport(key: string): HTMLElement | null;
}) => {
  if (target === 0) {
    return rows[0].indexOf(page === "home" ? "home-tab" : "apps-tab");
  }
  if (row === 0) {
    return 0;
  }
  const column = row === 0 ? 0 : rows[row].indexOf(selected);
  if (!getViewport(selected) && !getViewport(rows[target][0])) {
    return column;
  }
  const from = nodes.get(selected)?.getBoundingClientRect();
  if (!from) {
    return column;
  }
  const bounds = getViewport(rows[target][0])?.getBoundingClientRect();
  const nearest = rows[target].reduce(
    (nearest, key, column) => {
      const rect = nodes.get(key)?.getBoundingClientRect();
      if (!rect || (bounds && (rect.right <= bounds.left || rect.left >= bounds.right))) {
        return nearest;
      }
      const distance = Math.abs(rect.left + rect.right - from.left - from.right);
      return distance < nearest.distance ? { column, distance } : nearest;
    },
    { column, distance: Infinity },
  );
  return nearest.column;
};

// Remote transactions publish state synchronously; Preact owns every rendered node.
// No app/service commands are reimplemented here.
export const createHomeController = (
  env: Omit<
    HomeEnvironment,
    | "bridge"
    | "state"
    | "select"
    | "activate"
    | "showPage"
    | "choose"
    | "dismiss"
    | "menuChoices"
    | "applySearch"
    | "closeSearch"
    | "closeFolder"
    | "moveFolderItem"
    | "endFolderMove"
    | "launchEntry"
    | "openFolderEntryMenu"
    | "renameFolder"
    | "closeRename"
  >,
  transaction: (action: () => void) => void,
) => {
  const { runtime, settings, inventory, nodes } = env;
  const state = createStore<HomeState>({
    page: "home",
    appsEndOffset: 0,
    scroll: 0,
    continueOffset: 0,
    selected: "",
    active: true,
    appOffset: 0,
    moving: null,
    draft: null,
    menu: null,
    folder: null,
    folderMoving: null,
    query: "",
    searching: false,
    rename: null,
  });
  let timer: number | undefined;
  let enterDown = false;
  let started = false;
  let navigated = false;
  const cancelPress = () => {
    if (timer !== undefined) {
      window.clearTimeout(timer);
    }
    timer = undefined;
    enterDown = false;
  };
  const update = (patch: Partial<HomeState>) =>
    transaction(() => {
      const before = state.getSnapshot();
      if (Object.keys(patch).some((key) => before[key as keyof HomeState] !== patch[key as keyof HomeState])) {
        state.set({ ...before, ...patch });
      }
    });
  const homeIds = () => {
    const preferences = settings.getSnapshot();
    const saved = state.getSnapshot().draft || (preferences.homeInitialized ? preferences.home : []);
    // Movement must address the same visible IDs as the grid, not stale saved apps.
    return visibleDockEntries(
      runtime.config,
      saved,
      preferences,
      (id) => !inventory.getSnapshot().ready || !!runtime.apps.byId(id),
    );
  };
  const dockState = () => {
    const { home, homeInitialized, folders } = settings.getSnapshot();
    return { home: homeInitialized ? home : [], folders };
  };
  // Q65B fork: the shown entries of one folder, filtered like the dock.
  const folderIds = (id: string) => {
    const preferences = settings.getSnapshot();
    const folder = findFolder(preferences.folders, id);
    return visibleDockEntries(
      runtime.config,
      folder ? folder.items : [],
      preferences,
      (entry) => !inventory.getSnapshot().ready || !!runtime.apps.byId(entry),
    );
  };
  // Folders an entry can move to: not its own, not full; "New folder" first while folders can be added.
  const folderTargets = (menu: NonNullable<HomeState["menu"]>): readonly HomeMenuChoice[] => {
    const { folders, homeInitialized } = settings.getSnapshot();
    if (!homeInitialized || folderIdOf(menu.id) !== null) {
      return [];
    }
    const targets = folders
      .filter((folder) => folder.id !== menu.folder && folder.items.length < MAX_FOLDER_ITEMS)
      .map((folder) => ({
        action: "intoFolder" as const,
        label: "folders.untitled" as const,
        folder: { id: folder.id, name: folder.name },
      }));
    return folders.length < MAX_FOLDERS ? [NEW_FOLDER_CHOICE, ...targets] : targets;
  };
  // Navigation must address the same apps as the All apps grid.
  // The All apps list: not hidden, and matching the search in effect.
  const allApps = () =>
    searchApps(
      withoutHiddenApps(inventory.getSnapshot().apps, settings.getSnapshot().hiddenApps),
      state.getSnapshot().query,
    );
  const ids = () => (state.getSnapshot().page === "home" ? homeIds() : allApps().map((app) => app.id));
  const scrollApps = () => state.getSnapshot().page === "home" && usesHomeAppRail(settings.getSnapshot());
  const getScroller = (key: string) => {
    if (key.startsWith("continue:")) {
      return {
        track: env.continueItems.current,
        viewport: env.continueViewport.current,
        offset: "continueOffset",
      } as const;
    }
    // Q65B fork: the "+" tile is part of the app rail and must scroll into view too.
    if ((key.startsWith("app:") || key === DOCK_ADD_KEY) && scrollApps()) {
      return { track: env.appItems.current, viewport: env.appViewport.current, offset: "appOffset" } as const;
    }
    return null;
  };
  const sourceKey = (source: { type: string; number?: number }) => "input:" + source.type + ":" + source.number;
  const rows = () => {
    const preferences = settings.getSnapshot();
    const { page } = state.getSnapshot();
    const columns = getAppGridColumns(preferences.homeCardColumns, page);
    const appKeys = ids().map((id) => "app:" + id);
    const all = page === "apps" ? [ADD_APPS_KEY, APP_SEARCH_KEY, ...appKeys] : [...appKeys, DOCK_ADD_KEY];
    let rowLength: number = columns;
    if (scrollApps()) {
      rowLength = Math.max(1, all.length);
    } else if (page === "home") {
      rowLength = getHomeLineLength(preferences);
    }
    const appRows = Array.from({ length: Math.ceil(all.length / rowLength) }, (_, index) =>
      all.slice(index * rowLength, (index + 1) * rowLength),
    );
    const allRows: (readonly string[])[] = [HEADER_KEYS];
    if (page === "apps") {
      allRows.push(...appRows);
      if (appKeys.length) {
        allRows.push(["back-to-top"]);
      }
      return { allRows, scroll: "offset" as const };
    }
    const { items, inputs } = inventory.getSnapshot();
    const continueRows =
      preferences.continueWatching && items.length ? [items.map((item) => "continue:" + item.key)] : [];
    const inputRows = preferences.showInputsRow && inputs.length ? [inputs.map(sourceKey)] : [];
    const layout = getHomeLayout(preferences.homeLayout);
    const sectionRows = { apps: appRows, continueWatching: continueRows, inputs: inputRows };
    for (const section of [...layout.main, ...layout.belowFold]) {
      allRows.push(...sectionRows[section]);
    }
    return { allRows, scroll: layout.scroll };
  };
  const focus = (withinRow = false) => {
    if (document.hidden || runtime.settingsUi?.isOpen()) {
      update({ active: false });
      return;
    }
    const pending = state.getSnapshot();
    if (pending.moving && !ids().includes(pending.moving)) {
      update({ moving: null, draft: null });
      runtime.hideToast();
      cancelPress();
    }
    const menuFolder = pending.menu?.folder;
    const menuEntries = menuFolder && pending.folder?.id === menuFolder ? folderIds(menuFolder) : null;
    if (pending.menu && !(menuFolder ? menuEntries || [] : ids()).includes(pending.menu.id)) {
      update({ menu: null });
      cancelPress();
    }
    // Q65B fork: a folder that left the dock (deleted, or Home left) closes; focus then stays on the dock.
    if (pending.folder && (pending.page !== "home" || !homeIds().includes(folderEntryId(pending.folder.id)))) {
      update({ folder: null, folderMoving: null });
    }
    // A moved entry that left the folder (uninstalled, hidden, moved away) ends the move.
    const { folder: openFolder, folderMoving } = state.getSnapshot();
    if (folderMoving && !(openFolder && folderIds(openFolder.id).includes(folderMoving))) {
      update({ folderMoving: null });
    }
    if (pending.rename && (pending.page !== "home" || !homeIds().includes(folderEntryId(pending.rename.id)))) {
      update({ rename: null });
    }
    const { allRows: list, scroll: scrollMode } = rows();
    const old = state.getSnapshot().selected;
    // Allow a higher-priority rail to load after the initial Home render, until the user takes focus.
    // After any key press the user's selection stands, also when the dock holds only the "+" tile.
    const selected = getSelectedKey(list, old, navigated || (started && scrollMode !== "native"));
    // Q65B fork: the "+" tile alone does not fix the initial focus; wait for the first real dock entry.
    if (list[1]?.some((key) => key !== DOCK_ADD_KEY)) {
      started = true;
    }
    if (old !== selected) {
      cancelPress();
    }
    update({ selected, active: true });
    const node = nodes.get(selected);
    const main = env.rows.current;
    if (!node || !main || runtime.settingsUi?.isOpen()) {
      return;
    }
    if (inputScope.getPath().length === 1) {
      focusControl(node);
    }
    const scroller = getScroller(selected);
    if (scroller?.track && scroller.viewport) {
      const offset = revealHorizontalItem(
        scroller.track,
        node,
        state.getSnapshot()[scroller.offset],
        document.documentElement.dir === "rtl",
      );
      update({ [scroller.offset]: offset });
    }
    if (scrollMode === "native") {
      const viewport = env.viewport.current;
      if (viewport && !withinRow) {
        const anchor = node.closest("[data-home-scroll-anchor]");
        // Align the whole rail so focus scaling cannot move its resting position.
        const offset = anchor
          ? viewport.scrollTop + anchor.getBoundingClientRect().bottom - viewport.getBoundingClientRect().bottom
          : 0;
        viewport.scrollTop = Math.max(0, Math.round(offset));
      }
      update({ appsEndOffset: 0, scroll: 0 });
      return;
    }
    // Home's header and first row always use the top position. Avoid style/layout reads for each horizontal move.
    if (pending.page === "home" && (list[0].includes(selected) || list[1]?.includes(selected))) {
      update({ appsEndOffset: 0, scroll: 0 });
      return;
    }
    const mainTop = main.getBoundingClientRect().top;
    const apps = allApps();
    const lastCardKey = apps.length ? "app:" + apps[apps.length - 1].id : ADD_APPS_KEY;
    const lastAppRow = pending.page === "apps" ? list.find((row) => row.includes(lastCardKey)) : undefined;
    const lastApp = lastAppRow && nodes.get(lastAppRow[0]);
    const grid = lastApp?.parentElement;
    // The grid edge stays fixed while the last app's focus scale animates.
    const lastRowTop = lastApp && grid ? grid.getBoundingClientRect().bottom - lastApp.offsetHeight - mainTop : 0;
    const appsEndOffset = Math.max(0, Math.round(lastRowTop - APPS_END_CLEARANCE));
    if (selected === "back-to-top" || (pending.scroll === pending.appsEndOffset && lastAppRow?.includes(selected))) {
      update({ appsEndOffset, scroll: appsEndOffset });
      return;
    }
    const rect = node.getBoundingClientRect();
    const viewportBounds = main.parentElement?.getBoundingClientRect();
    const origin = viewportBounds?.top || 0;
    const scroll = getScrollOffset({
      selected,
      rows: list,
      previous: pending.scroll,
      top: rect.top - mainTop + origin,
      bottom: rect.bottom - mainTop + origin,
      origin,
      limit: (viewportBounds?.bottom || document.documentElement.clientHeight) - BOTTOM_SCROLL_CLEARANCE,
    });
    update({ appsEndOffset, scroll });
  };
  const select = (selected: string, withinRow = false) => {
    navigated = true;
    if (state.getSnapshot().selected !== selected) {
      cancelPress();
    }
    update({ selected });
    focus(withinRow);
  };
  const endMove = () => {
    const draft = state.getSnapshot().draft;
    if (draft) {
      settings.update({ home: [...homeIds()] });
    }
    update({ moving: null, draft: null });
    runtime.hideToast();
  };
  const dismiss = () => {
    update({ menu: null });
    focus();
  };
  // Q65B fork: reorder inside the open folder. Each step is saved, so nothing is lost if the folder closes.
  const endFolderMove = () => update({ folderMoving: null });
  const moveFolderItem = (target: string) => {
    const { folder, folderMoving } = state.getSnapshot();
    if (folder && folderMoving) {
      // An entry that is no longer shown must not be reordered out of sight.
      if (!folderIds(folder.id).includes(folderMoving)) {
        endFolderMove();
        return;
      }
      const patch = reorderFolderPatch(settings.getSnapshot(), folder.id, folderMoving, target);
      if (patch) {
        settings.update(patch);
      }
    }
  };
  const closeFolder = () => {
    update({ folder: null, folderMoving: null });
    focus();
  };
  const closeRename = () => {
    update({ rename: null });
    focus();
  };
  const renameFolder = (name: string) => {
    const open = state.getSnapshot().rename;
    if (open) {
      const { folders } = settings.getSnapshot();
      settings.update({
        folders: folders.map((folder) => (folder.id === open.id ? { ...folder, name: cleanFolderName(name) } : folder)),
      });
    }
    closeRename();
  };
  const closeSearch = () => {
    update({ searching: false });
    focus();
  };
  // Q65B fork: shows the matches and puts the focus on the first one, or back on the Search tile.
  const applySearch = (text: string) => {
    if (state.getSnapshot().searching) {
      update({ searching: false, query: text.trim().slice(0, APP_SEARCH_MAX_LENGTH) });
      const first = state.getSnapshot().query ? ids()[0] : undefined;
      update({ selected: first ? "app:" + first : APP_SEARCH_KEY });
    }
    focus();
  };
  const clearSearch = () => {
    update({ query: "", selected: APP_SEARCH_KEY });
    focus();
  };
  const showPage = (page: Page) => {
    navigated = true;
    cancelPress();
    endMove();
    update({
      page,
      appsEndOffset: 0,
      scroll: 0,
      menu: null,
      folder: null,
      folderMoving: null,
      rename: null,
      searching: false,
      query: "",
      selected: page === "home" ? "home-tab" : "apps-tab",
    });
    focus();
  };
  // Opens one dock entry: an app, web link, input or PS5; a folder card opens the folder.
  const launchEntry = (id: string) => {
    const entry = parseDockEntry(runtime.config, id);
    const app = entry ? null : runtime.apps.byId(id);
    if (entry?.kind === "folder") {
      cancelPress();
      update({ folder: { id: entry.folderId }, folderMoving: null, menu: null });
    } else if (entry?.kind === "web") {
      const link = findWebLink(settings.getSnapshot().webLinks, entry);
      if (link) {
        runtime.apps.openUrl(link.url);
      } else {
        runtime.toast(runtime.translate("dock.webMissing"));
      }
    } else if (entry) {
      const source = findDockSource(runtime.config, entry, runtime.inputs.getSnapshot().sources, (input) =>
        runtime.inputs.label(input),
      );
      if (source) {
        runtime.inputs.show(source);
      } else {
        runtime.toast(runtime.translate(entry.kind === "ps5" ? "dock.ps5Missing" : "dock.inputMissing"));
      }
    } else if (app) {
      runtime.apps.launch(app);
    }
  };
  const activate = (key: string) => {
    if (key === "gear") {
      endMove();
      update({ folder: null, folderMoving: null, rename: null, searching: false });
      runtime.settingsUi?.open();
    } else if (key === "samsung-home-shortcut") {
      if (runtime.homewatch.openSamsungHome) {
        runtime.homewatch.openSamsungHome();
      } else {
        runtime.homewatch.useSamsungHome();
      }
    } else if (key === "home-tab" || key === "apps-tab") {
      showPage(key === "home-tab" ? "home" : "apps");
    } else if (key === "back-to-top") {
      select(ADD_APPS_KEY);
    } else if (key === APP_SEARCH_KEY) {
      cancelPress();
      update({ searching: true });
    } else if (key === ADD_APPS_KEY) {
      runtime.apps.openStore();
    } else if (key === DOCK_ADD_KEY) {
      endMove();
      update({ folder: null, folderMoving: null, rename: null });
      if (runtime.settingsUi?.openAt) {
        runtime.settingsUi.openAt("apps");
      } else {
        runtime.settingsUi?.open();
      }
    } else if (key.startsWith("app:")) {
      launchEntry(key.slice(4));
    } else if (key.startsWith("continue:")) {
      // Use the current service record; stale cards must not launch.
      const item = runtime.continueWatching.getSnapshot().items.find((item) => item.key === key.slice(9));
      if (item) {
        runtime.continueWatching.open(item);
      }
    } else {
      const source = inventory.getSnapshot().inputs.find((source) => sourceKey(source) === key);
      if (source) {
        runtime.inputs.show(source);
      }
    }
  };
  const openFolderEntryMenu = (id: string) => {
    const open = state.getSnapshot().folder;
    if (open && folderIds(open.id).includes(id)) {
      update({ menu: { id, folder: open.id } });
    }
  };
  const withFolderTargets = (choices: readonly HomeMenuChoice[], menu: NonNullable<HomeState["menu"]>) =>
    folderTargets(menu).length ? choices : choices.filter((choice) => choice.action !== "toFolder");
  const entryChoices = (): readonly HomeMenuChoice[] => {
    const menu = state.getSnapshot().menu;
    if (menu?.pick) {
      return folderTargets(menu);
    }
    if (menu?.folder) {
      // Move needs a second shown entry to trade places with.
      const movable = folderIds(menu.folder).length > 1;
      const choices = FOLDER_ENTRY_MENU_CHOICES.filter((choice) => movable || choice.action !== "move");
      return withFolderTargets(choices, menu);
    }
    if (state.getSnapshot().page === "home") {
      return menu && folderIdOf(menu.id) === null
        ? withFolderTargets(HOME_ENTRY_MENU_CHOICES, menu)
        : FOLDER_CARD_MENU_CHOICES;
    }
    const selected = isOnHome(dockState(), state.getSnapshot().menu?.id || "");
    return [selected ? APP_MENU_CHOICES.remove : APP_MENU_CHOICES.add, APP_MENU_CHOICES.hide];
  };
  const menuChoices = (): readonly HomeMenuChoice[] => {
    const menu = state.getSnapshot().menu;
    const choices = entryChoices();
    if (!menu || menu.pick || !runtime.settingsUi?.openAt) {
      return choices;
    }
    // PS5, HDMI inputs and web links can have their own picture like an app; folders cannot.
    const entry = parseDockEntry(runtime.config, menu.id);
    const hasIcon = entry ? entry.kind !== "folder" : !!runtime.apps.byId(menu.id);
    return hasIcon ? [...choices, ICON_CHOICE] : choices;
  };
  // Into a folder, into a new folder, or out of the open folder. From the dock, focus follows to the folder card.
  const moveFolderEntry = (menu: NonNullable<HomeState["menu"]>, choice: HomeMenuChoice) => {
    const current = dockState();
    const created =
      choice.action === "newFolder"
        ? {
            id: createWebLinkId(current.folders),
            name: nextFolderName(current.folders, (number) => runtime.translate("folders.numbered", { number })),
          }
        : null;
    const target = created ? created.id : choice.folder?.id || "";
    let patch = null;
    if (created) {
      patch = newFolderPatch(current, menu.id, created);
    } else if (choice.action === "intoFolder") {
      patch = moveToFolderPatch(current, menu.id, target);
    } else if (menu.folder && findFolder(current.folders, menu.folder)?.items.includes(menu.id)) {
      // Only out: an entry that already left the folder must not be put back by the toggle.
      patch = toggleFolderItemPatch(current, menu.folder, menu.id);
    }
    if (patch) {
      settings.update(patch);
      if (!menu.folder && target) {
        update({ selected: "app:" + folderEntryId(target) });
      }
    }
    focus();
  };
  const choose = (index: number) => {
    const menu = state.getSnapshot().menu;
    const choice = menuChoices()[index];
    if (!menu || !choice) {
      return;
    }
    if (choice.action === "toFolder") {
      update({ menu: { ...menu, pick: true } });
      return;
    }
    const renamed = folderIdOf(menu.id);
    if (choice.action === "rename" && renamed !== null) {
      update({ menu: null, rename: { id: renamed } });
      return;
    }
    if (choice.action === "icon") {
      update({ menu: null, folder: null, folderMoving: null });
      runtime.settingsUi?.openAt?.("apps", menu.id);
      return;
    }
    update({ menu: null });
    if (choice.action === "intoFolder" || choice.action === "newFolder" || choice.action === "outOfFolder") {
      moveFolderEntry(menu, choice);
      return;
    }
    if (choice.action === "move" && menu.folder) {
      // The panel shows its own hint: the toast sits below the folder.
      update({ folderMoving: menu.id });
      return;
    }
    if (choice.action === "move") {
      update({ moving: menu.id, draft: [...homeIds()] });
      env.showMoveInstructions();
      focus();
      return;
    }
    const before = ids();
    const at = before.indexOf(menu.id);
    if (choice.action === "hide") {
      settings.update(hideAppPatch(settings.getSnapshot(), menu.id));
      const after = ids();
      const nextApp = after[Math.min(Math.max(at, 0), after.length - 1)];
      // With no result left in a search, the focus stays on the way to search again.
      const emptyKey = state.getSnapshot().query ? APP_SEARCH_KEY : ADD_APPS_KEY;
      update({ selected: nextApp ? "app:" + nextApp : emptyKey });
      focus();
      return;
    }
    const preferences = settings.getSnapshot();
    const folderId = folderIdOf(menu.id);
    if (choice.action === "add") {
      settings.update({ home: [...homeIds(), menu.id] });
    } else if (folderId !== null) {
      // Removing a folder card deletes the folder; its entries return to the dock in its place.
      settings.update(deleteFolderPatch(preferences, folderId));
    } else {
      settings.update(withoutEntry(dockState(), menu.id));
    }
    // Removing an entry from the open folder leaves the dock focus where it is.
    if (state.getSnapshot().page === "home" && !menu.folder) {
      const after = ids();
      const nextApp = after[Math.min(Math.max(at, 0), after.length - 1)];
      const firstInput = inventory.getSnapshot().inputs[0];
      const fallback = firstInput ? sourceKey(firstInput) : "home-tab";
      update({ selected: nextApp ? "app:" + nextApp : fallback });
    }
    focus();
  };
  const K = runtime.config.KEY;
  const keydown = (code: number, event: Pick<KeyboardEvent, "preventDefault">) =>
    transaction(() => {
      const current = state.getSnapshot();
      // Rows run right to left in RTL languages, so Left moves to the next item there.
      const rtl = window.document?.documentElement.dir === "rtl";
      const delta = code === K.UP || (code === K.LEFT && !rtl) || (code === K.RIGHT && rtl) ? -1 : 1;
      if (![K.LEFT, K.RIGHT, K.UP, K.DOWN, K.BACK, K.ESC, K.ENTER].includes(code)) {
        return;
      }
      event.preventDefault();
      navigated = true;
      if (current.moving) {
        if (code === K.ENTER || code === K.BACK || code === K.ESC) {
          if (code !== K.ENTER || !enterDown) {
            enterDown = code === K.ENTER;
            endMove();
          }
          return;
        }
        // A row only moves sideways; a column only moves up and down.
        const vertical = code === K.UP || code === K.DOWN;
        const column = current.page === "home" && getHomeAppArrangement(settings.getSnapshot()) === "column";
        if ((scrollApps() && vertical) || (column && !vertical)) {
          return;
        }
        const home = [...homeIds()];
        const from = home.indexOf(current.moving);
        const step = vertical ? getHomeLineLength(settings.getSnapshot()) : 1;
        const to = Math.max(0, Math.min(home.length - 1, from + delta * step));
        update({ draft: moveItem(home, from, to, current.moving) });
        focus();
        return;
      }
      if (code === K.ENTER) {
        if (enterDown) {
          return;
        }
        enterDown = true;
        const selected = current.selected;
        timer = window.setTimeout(() => {
          timer = undefined;
          if (enterDown && selected.startsWith("app:")) {
            update({ menu: { id: selected.slice(4) } });
          }
        }, runtime.config.LONG_PRESS_MS);
        return;
      }
      if (code === K.BACK || code === K.ESC) {
        // Back first returns the full list, then leaves All apps.
        if (current.page === "apps" && current.query) {
          clearSearch();
        } else if (current.page !== "home") {
          showPage("home");
        }
        return;
      }
      const { allRows: all } = rows();
      const row = all.findIndex((items) => items.includes(current.selected));
      if (row < 0) {
        focus();
        return;
      }
      const horizontal = code === K.LEFT || code === K.RIGHT;
      const target = horizontal ? row : row + delta;
      if (target < 0 || target >= all.length) {
        return;
      }
      const column = horizontal
        ? all[row].indexOf(current.selected) + delta
        : getVerticalColumn({
            rows: all,
            row,
            target,
            selected: current.selected,
            page: current.page,
            nodes,
            getViewport: (key) => getScroller(key)?.viewport || null,
          });
      select(all[target][Math.max(0, Math.min(all[target].length - 1, column))], horizontal);
    });
  const keyup = (code: number) => {
    if (code !== K.ENTER) {
      return;
    }
    enterDown = false;
    if (timer === undefined) {
      return;
    }
    window.clearTimeout(timer);
    timer = undefined;
    if (!state.getSnapshot().menu && !state.getSnapshot().moving) {
      activate(state.getSnapshot().selected);
    }
  };
  const inputScope = createInputScope({
    onCancel: cancelPress,
    handle({ code, nativeEvent, phase }) {
      if (phase === "down") {
        keydown(code, nativeEvent);
      } else {
        keyup(code);
      }
      return "native";
    },
  });
  const bridge = {
    inputScope,
    cancelInput: cancelPress,
    render: focus,
    buildRows: focus,
    refreshApps: focus,
    focus,
    blur() {
      cancelPress();
      // Leaving the launcher drops the search; it is never saved.
      update({
        active: false,
        menu: null,
        folder: null,
        folderMoving: null,
        rename: null,
        searching: false,
        query: "",
      });
    },
    keydown,
    keyup,
  };
  return {
    ...env,
    state,
    bridge,
    select,
    activate,
    showPage,
    choose,
    dismiss,
    menuChoices,
    closeFolder,
    moveFolderItem,
    endFolderMove,
    launchEntry,
    openFolderEntryMenu,
    renameFolder,
    closeRename,
    applySearch,
    closeSearch,
  };
};
