import { act, fireEvent, screen } from "@testing-library/preact";
import { afterEach, expect, test, vi } from "vitest";

import { launcherConfig } from "../../../launcherConfig";
import { InputScopeContext } from "../../../shared/input/context";
import { createInputDispatcher } from "../../../shared/input/createInputDispatcher";
import { createInputScope } from "../../../shared/input/createInputScope";
import { renderWithEnglish } from "../../../test/renderWithEnglish";
import { createCardEnvironment } from "../../test/createCardEnvironment";
import type { HomeEnvironment } from "../../types";

import { AppSearchDialog } from "./AppSearchDialog";

const { KEY } = launcherConfig;
const disposers: (() => void)[] = [];
afterEach(() => disposers.splice(0).forEach((dispose) => dispose()));

test("the search box opens the keyboard on the current search; Done submits, Back cancels, closed it frees the remote", async () => {
  const env = createCardEnvironment("app-search");
  const close = () => env.state.set({ ...env.state.getSnapshot(), searching: false });
  const applySearch = vi.fn(close);
  const closeSearch = vi.fn(close);
  const home = Object.assign(env, {
    applySearch,
    closeSearch,
    runtime: { ...env.runtime, config: launcherConfig },
  }) as HomeEnvironment;
  const parent = vi.fn(() => "native" as const);
  const root = createInputScope({ handle: parent });
  renderWithEnglish(
    <InputScopeContext.Provider value={root}>
      <AppSearchDialog env={home} />
    </InputScopeContext.Provider>,
  );
  const input = createInputDispatcher(KEY, [root]);
  disposers.push(input.dispose);
  const press = async (code: number) => {
    await act(() => input.keydown(code, { preventDefault: vi.fn() }));
    await act(() => input.keyup(code, { preventDefault: vi.fn() }));
  };
  const open = () => act(() => env.state.set({ ...env.state.getSnapshot(), query: "tu", searching: true }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await open();
  const field = screen.getByRole<HTMLInputElement>("textbox", { name: "App name" });
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe("tu");
  fireEvent.input(field, { target: { value: "net" } });
  await press(KEY.IME_DONE);
  expect(applySearch).toHaveBeenCalledExactlyOnceWith("net");
  expect(screen.queryByRole("dialog")).toBeNull();
  await open();
  await press(KEY.BACK);
  expect(closeSearch).toHaveBeenCalledOnce();
  expect(parent).not.toHaveBeenCalled();
  await press(KEY.DOWN);
  expect(parent).toHaveBeenCalled();
});
