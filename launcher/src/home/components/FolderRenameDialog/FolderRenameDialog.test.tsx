import { act, fireEvent, screen } from "@testing-library/preact";
import { afterEach, expect, test, vi } from "vitest";

import type { SettingsSnapshot } from "../../../contracts/preferences";
import { launcherConfig } from "../../../launcherConfig";
import { InputScopeContext } from "../../../shared/input/context";
import { createInputDispatcher } from "../../../shared/input/createInputDispatcher";
import { createInputScope } from "../../../shared/input/createInputScope";
import { createStore } from "../../../shared/state/createStore";
import { renderWithEnglish } from "../../../test/renderWithEnglish";
import { createCardEnvironment } from "../../test/createCardEnvironment";
import type { HomeEnvironment } from "../../types";

import { FolderRenameDialog } from "./FolderRenameDialog";

const { KEY } = launcherConfig;
const disposers: (() => void)[] = [];
afterEach(() => disposers.splice(0).forEach((dispose) => dispose()));

const harness = () => {
  const env = createCardEnvironment("app:__folder.f1");
  const settings = createStore({ folders: [{ id: "f1", name: "Games", items: [] }] } as unknown as SettingsSnapshot);
  const close = () => env.state.set({ ...env.state.getSnapshot(), rename: null });
  const renameFolder = vi.fn(close);
  const closeRename = vi.fn(close);
  const home = Object.assign(env, {
    settings,
    renameFolder,
    closeRename,
    runtime: { ...env.runtime, config: launcherConfig },
  }) as HomeEnvironment;
  const parent = vi.fn(() => "native" as const);
  const root = createInputScope({ handle: parent });
  renderWithEnglish(
    <InputScopeContext.Provider value={root}>
      <FolderRenameDialog env={home} />
    </InputScopeContext.Provider>,
  );
  const input = createInputDispatcher(KEY, [root]);
  disposers.push(input.dispose);
  const press = async (code: number) => {
    await act(() => input.keydown(code, { preventDefault: vi.fn() }));
    await act(() => input.keyup(code, { preventDefault: vi.fn() }));
  };
  const open = (id = "f1") => act(() => env.state.set({ ...env.state.getSnapshot(), rename: { id } }));
  return { parent, press, open, renameFolder, closeRename };
};

test("the rename box opens the keyboard on the current name; Done saves what was typed", async () => {
  const h = harness();
  await h.open();
  const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Name" });
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe("Games");
  fireEvent.input(field, { target: { value: "Films" } });
  await h.press(KEY.IME_DONE);
  expect(h.renameFolder).toHaveBeenCalledExactlyOnceWith("Films");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(h.parent).not.toHaveBeenCalled();
});

test("Back cancels; with the keyboard closed, OK opens it again and arrows stay in the box", async () => {
  const h = harness();
  await h.open();
  const field = screen.getByRole("textbox", { name: "Name" });
  field.blur();
  await h.press(KEY.DOWN);
  await h.press(KEY.ENTER);
  expect(document.activeElement).toBe(field);
  expect(h.renameFolder).not.toHaveBeenCalled();
  await h.press(KEY.BACK);
  expect(h.closeRename).toHaveBeenCalledOnce();
  expect(h.renameFolder).not.toHaveBeenCalled();
  expect(h.parent).not.toHaveBeenCalled();
});

test("the keyboard's Done saves even when the field already lost focus", async () => {
  const h = harness();
  await h.open();
  const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Name" });
  fireEvent.input(field, { target: { value: "Sport" } });
  field.blur();
  await h.press(KEY.IME_DONE);
  expect(h.renameFolder).toHaveBeenCalledExactlyOnceWith("Sport");
});

test("a box for a folder that is gone shows nothing and leaves the remote to Home", async () => {
  const h = harness();
  await h.open("gone");
  expect(screen.queryByRole("dialog")).toBeNull();
  await h.press(KEY.DOWN);
  expect(h.parent).toHaveBeenCalled();
});
