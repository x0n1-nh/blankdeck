import { act, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it, test, vi } from "vitest";

import type { SettingsSnapshot } from "../../../contracts/preferences";
import { launcherConfig } from "../../../launcherConfig";
import { InputScopeContext } from "../../../shared/input/context";
import { createInputDispatcher } from "../../../shared/input/createInputDispatcher";
import { createInputScope } from "../../../shared/input/createInputScope";
import { createStore } from "../../../shared/state/createStore";
import { renderWithEnglish } from "../../../test/renderWithEnglish";
import { createCardEnvironment } from "../../test/createCardEnvironment";
import type { HomeEnvironment } from "../../types";

import { firstShownRow, FOLDER_PANEL_COLUMNS, FOLDER_PANEL_ROWS, FolderPanel, moveInGrid } from "./FolderPanel";

const { KEY } = launcherConfig;
const disposers: (() => void)[] = [];
afterEach(() => disposers.splice(0).forEach((dispose) => dispose()));

describe("firstShownRow", () => {
  it("keeps the focused tile inside the rows the panel shows, for every position of a full folder", () => {
    const count = 50;
    for (let index = 0; index < count; index++) {
      const first = firstShownRow(index, count);
      const row = Math.floor(index / FOLDER_PANEL_COLUMNS);
      expect(row).toBeGreaterThanOrEqual(first);
      expect(row).toBeLessThan(first + FOLDER_PANEL_ROWS);
    }
    expect(firstShownRow(14, 15)).toBe(0);
  });
});

describe("moveInGrid", () => {
  it("moves within a five-column grid and stops at its edges", () => {
    expect(moveInGrid(0, 7, "left")).toBe(0);
    expect(moveInGrid(0, 7, "up")).toBe(0);
    expect(moveInGrid(4, 7, "right")).toBe(4);
    expect(moveInGrid(1, 7, "down")).toBe(6);
    expect(moveInGrid(3, 7, "down")).toBe(6);
    expect(moveInGrid(6, 7, "right")).toBe(6);
    expect(moveInGrid(6, 7, "down")).toBe(6);
    expect(moveInGrid(6, 7, "up")).toBe(1);
  });
});

const harness = (items: readonly string[]) => {
  const env = createCardEnvironment("app:__folder.f1");
  const settings = createStore({
    folders: [{ id: "f1", name: "Games", items }],
    hiddenApps: [],
    webLinks: [{ id: "w1", name: "Rai", url: "https://rai.it" }],
    inputNames: {},
    customIcons: {},
  } as unknown as SettingsSnapshot);
  const closeFolder = vi.fn(() => env.state.set({ ...env.state.getSnapshot(), folder: null }));
  const launchEntry = vi.fn();
  const home = Object.assign(env, {
    settings,
    closeFolder,
    launchEntry,
    runtime: { ...env.runtime, config: launcherConfig },
  }) as HomeEnvironment;
  const parent = vi.fn(() => "native" as const);
  const root = createInputScope({ handle: parent });
  renderWithEnglish(
    <InputScopeContext.Provider value={root}>
      <FolderPanel env={home} />
    </InputScopeContext.Provider>,
  );
  const input = createInputDispatcher(KEY, [root]);
  disposers.push(input.dispose);
  const press = async (code: number) => {
    await act(() => input.keydown(code, { preventDefault: vi.fn() }));
    await act(() => input.keyup(code, { preventDefault: vi.fn() }));
  };
  const open = () => act(() => env.state.set({ ...env.state.getSnapshot(), folder: { id: "f1" } }));
  return { env, input, parent, press, open, closeFolder, launchEntry };
};

test("an open folder owns the remote: arrows move, OK closes and launches, Home never sees the keys", async () => {
  const h = harness(["__ps5", "__web.w1"]);
  await h.open();
  expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "Games" }));
  await h.press(KEY.RIGHT);
  expect(screen.getByRole("button", { name: "Rai" }).getAttribute("data-focused")).toBe("true");
  await h.press(KEY.ENTER);
  expect(h.closeFolder).toHaveBeenCalledOnce();
  expect(h.launchEntry).toHaveBeenCalledExactlyOnceWith("__web.w1");
  expect(h.parent).not.toHaveBeenCalled();
});

test("Back closes the folder; an empty folder says where to add entries", async () => {
  const h = harness(["__web.gone"]);
  await h.open();
  expect(screen.getByText(/This folder is empty/)).toBeTruthy();
  await h.press(KEY.ENTER);
  expect(h.launchEntry).not.toHaveBeenCalled();
  await h.press(KEY.BACK);
  expect(h.closeFolder).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("OK held in a folder opens the entry's menu and launches nothing; the menu then owns the remote", async () => {
  vi.useFakeTimers();
  try {
    const h = harness(["__ps5", "__web.w1"]);
    const openFolderEntryMenu = vi.fn((id: string) =>
      h.env.state.set({ ...h.env.state.getSnapshot(), menu: { id, folder: "f1" } }),
    );
    Object.assign(h.env, { openFolderEntryMenu });
    await h.open();
    await act(() => h.input.keydown(KEY.ENTER, { preventDefault: vi.fn() }));
    await act(() => {
      vi.advanceTimersByTime(launcherConfig.LONG_PRESS_MS);
    });
    await act(() => h.input.keyup(KEY.ENTER, { preventDefault: vi.fn() }));
    expect(openFolderEntryMenu).toHaveBeenCalledExactlyOnceWith("__ps5");
    expect(h.launchEntry).not.toHaveBeenCalled();
    await h.press(KEY.BACK);
    expect(h.closeFolder).not.toHaveBeenCalled();
    (document.activeElement as HTMLElement).blur();
    await act(() => h.env.state.set({ ...h.env.state.getSnapshot(), menu: null }));
    expect(document.activeElement).toBe(screen.getByRole("dialog", { name: "Games" }));
  } finally {
    vi.useRealTimers();
  }
});

test("in move mode the arrows move the entry with the focus; OK or Back drops it and launches nothing", async () => {
  const h = harness(["__ps5", "__web.w1"]);
  const state = () => h.env.state.getSnapshot();
  const moveFolderItem = vi.fn((target: string) => {
    expect(target).toBe("__web.w1");
    const settings = h.env.settings as unknown as { set(next: SettingsSnapshot): void };
    settings.set({
      ...h.env.settings.getSnapshot(),
      folders: [{ id: "f1", name: "Games", items: ["__web.w1", "__ps5"] }],
    });
  });
  const endFolderMove = vi.fn(() => h.env.state.set({ ...state(), folderMoving: null }));
  Object.assign(h.env, { moveFolderItem, endFolderMove });
  await h.open();
  const startMove = () => act(() => h.env.state.set({ ...state(), folderMoving: "__ps5" }));
  await startMove();
  expect(screen.getByRole("status").textContent).toContain("OK to drop");
  await h.press(KEY.RIGHT);
  expect(moveFolderItem).toHaveBeenCalledOnce();
  const buttons = screen.getAllByRole("button");
  expect(buttons[1].getAttribute("data-moving")).toBe("true");
  expect(buttons[1].getAttribute("data-focused")).toBe("true");
  await h.press(KEY.ENTER);
  expect(endFolderMove).toHaveBeenCalledOnce();
  expect(h.launchEntry).not.toHaveBeenCalled();
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getAllByRole("button")[1].getAttribute("data-focused")).toBe("true");
  await startMove();
  await h.press(KEY.BACK);
  expect(endFolderMove).toHaveBeenCalledTimes(2);
  expect(h.closeFolder).not.toHaveBeenCalled();
});
