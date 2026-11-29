import { act, fireEvent } from "@testing-library/preact";
import { beforeEach, expect, test, vi } from "vitest";

import type { WatcherSwitch } from "../../../../contracts/homeWatcher";
import { createNavigation } from "../../../../shared/navigation/createNavigation";
import { createStore } from "../../../../shared/state/createStore";
import { renderWithEnglish } from "../../../../test/renderWithEnglish";
import type { SettingsDrawerState } from "../../../layout/categories";

import { WatcherSettings } from "./WatcherSettings";

interface Pending {
  asked: boolean | null;
  done(value: WatcherSwitch): void;
  failed(): void;
}
const requests: Pending[] = [];
const drawer = createStore<SettingsDrawerState>({ category: "apps", expanded: true });
const environment = {
  navigation: createNavigation(() => undefined),
  drawer,
  services: {
    watcher: {
      readSwitch: (done: Pending["done"], failed: Pending["failed"]) => requests.push({ asked: null, done, failed }),
      setSwitch: (asked: boolean, done: Pending["done"], failed: Pending["failed"]) =>
        requests.push({ asked, done, failed }),
    },
  },
};
vi.mock("../../../hooks/useSettingsEnvironment", () => ({ useSettingsEnvironment: () => environment }));

beforeEach(() => {
  requests.length = 0;
  drawer.set({ category: "apps", expanded: true });
});

test("the switch cannot be changed until the service answers, and shows only what the service reports", async () => {
  const { getByRole } = renderWithEnglish(<WatcherSettings active />);
  const toggle = () => getByRole("switch");
  const status = () => getByRole("status").textContent;
  fireEvent.click(toggle());
  expect(requests).toHaveLength(1);
  await act(() => requests[0].failed());
  expect(toggle().getAttribute("aria-disabled")).toBe("true");
  expect(status()).toContain("Not available");

  await act(() => drawer.set({ category: "data", expanded: true }));
  await act(() => drawer.set({ category: "apps", expanded: true }));
  await act(() => requests[1].done({ enabled: true, status: "saved" }));
  fireEvent.click(toggle());
  fireEvent.click(toggle());
  expect(requests.map((request) => request.asked)).toEqual([null, null, false]);
  // Nothing changes before the reply.
  expect(toggle().getAttribute("aria-checked")).toBe("true");
  await act(() => requests[2].done({ enabled: false, status: "unsaved" }));
  expect(toggle().getAttribute("aria-checked")).toBe("false");
  expect(status()).toContain("not saved");
  fireEvent.click(toggle());
  await act(() => requests[3].done({ enabled: false, status: "unsaved" }));
  expect(status()).toContain("could not be turned on");
});
