import { act, fireEvent, screen } from "@testing-library/preact";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { WallpaperServiceState } from "../../../platform/tizen/createWallpaperPlatform";
import { DEFAULT_SETTINGS } from "../../../services/preferences/defaults";
import { createBackup } from "../../../shared/backup/backupFormat";
import { InputScopeContext } from "../../../shared/input/context";
import { createInputScope } from "../../../shared/input/createInputScope";
import { createNavigation } from "../../../shared/navigation/createNavigation";
import { createStore } from "../../../shared/state/createStore";
import { renderWithEnglish } from "../../../test/renderWithEnglish";
import type { SettingsDrawerState } from "../../layout/categories";

import { DataSettings } from "./DataSettings";

const POLL_MS = 2000;
const REQUEST = 7;
const IDLE: WallpaperServiceState = {
  busy: false,
  current: null,
  download: null,
  errorRequest: null,
  import: null,
  lastError: null,
  ready: true,
  received: null,
  request: 0,
};
const open = (kind: "backup-send" | "backup-receive"): WallpaperServiceState => ({
  ...IDLE,
  import: { kind, expiresAt: Date.now() + 600000, pin: "123456", port: 47791, request: REQUEST },
});
const snapshot = { ...DEFAULT_SETTINGS, home: ["one.app"], homeInitialized: true, timeFormat: "24", tempUnit: "C" };

const service = {
  state: IDLE,
  calls: [] as string[],
  bodies: [] as string[],
  // While set, the reply that opens a page is kept here.
  held: null as (() => void) | null,
  hold: false,
};
const wallpaper = {
  address: (done: (ip: string | null) => void) => done("192.0.2.5"),
  call: (
    action: string,
    _params: Record<string, string>,
    done: (state: WallpaperServiceState | null) => void,
    body?: string,
  ) => {
    service.calls.push(action);
    if (body !== undefined) {
      service.bodies.push(body);
    }
    const reply = service.state;
    if (service.hold && action.startsWith("backup/")) {
      service.held = () => done(reply);
    } else {
      done(reply);
    }
  },
};
const navigation = createNavigation(() => undefined);
const actions = { replaceSettings: vi.fn(), resetLauncher: vi.fn() };
const drawer = createStore<SettingsDrawerState>({ category: "data", expanded: true });
const environment = {
  navigation,
  actions,
  drawer,
  services: { wallpaper },
  // Validation itself is covered with the real settings service in the Node tests.
  settings: { getSnapshot: () => snapshot, normalize: (value: unknown) => ({ ...snapshot, ...(value as object) }) },
  updates: createStore({ installedVersion: "3.13.0" }),
};
vi.mock("../../hooks/useSettingsEnvironment", () => ({ useSettingsEnvironment: () => environment }));

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(service, { state: IDLE, calls: [], bodies: [], held: null, hold: false });
  actions.replaceSettings.mockClear();
  actions.resetLauncher.mockClear();
  drawer.set({ category: "data", expanded: true });
});
afterEach(() => vi.useRealTimers());

const renderPane = () => {
  const scope = createInputScope({ modal: true, handle: () => "native" as const, onCancel: () => undefined });
  return renderWithEnglish(
    <InputScopeContext.Provider value={scope}>
      <DataSettings active />
    </InputScopeContext.Provider>,
  );
};
const button = (key: string) => document.querySelector<HTMLElement>(`[data-key="${key}"]`);
const choose = (key: string) =>
  void act(() => {
    fireEvent.click(button(key) as HTMLElement);
  });
const poll = (state: WallpaperServiceState) => {
  service.state = state;
  void act(() => {
    vi.advanceTimersByTime(POLL_MS);
  });
};
const backupFile = () => createBackup(snapshot as unknown as Parameters<typeof createBackup>[0], "3.13.0", new Date(0));

test("nothing listens until chosen; saving sends the backup and shows the address and PIN", () => {
  renderPane();
  expect(service.calls).toEqual([]);
  service.state = open("backup-send");
  choose("backup:send");
  expect(service.calls).toEqual(["backup/send"]);
  expect((JSON.parse(service.bodies[0]) as { settings: { home: string[] } }).settings.home).toEqual(["one.app"]);
  expect(document.body.textContent).toContain("http://192.0.2.5:47791");
  expect(document.body.textContent).toContain("123456");
  service.state = IDLE;
  choose("backup:send");
  expect(service.calls).toEqual(["backup/send", "import/stop"]);
});

test("a received file is applied only after confirmation, and its page is cleared first", () => {
  renderPane();
  service.state = open("backup-receive");
  choose("backup:receive");
  poll({ ...IDLE, backup: { request: REQUEST, text: backupFile() } });
  expect(service.calls.slice(-1)).toEqual(["import/stop"]);
  expect(actions.replaceSettings).not.toHaveBeenCalled();
  expect(screen.getByText(/dock items 1, folders 0/)).toBeTruthy();
  choose("backup:apply");
  expect(actions.replaceSettings).toHaveBeenCalledTimes(1);
  expect(button("backup:apply")).toBeNull();
});

test("cancel, a bad file and another request's file change nothing", () => {
  renderPane();
  service.state = open("backup-receive");
  choose("backup:receive");
  poll({ ...open("backup-receive"), backup: { request: REQUEST - 1, text: backupFile() } });
  expect(button("backup:apply")).toBeNull();
  poll({ ...IDLE, backup: { request: REQUEST, text: "{" } });
  expect(document.body.textContent).toContain("Nothing changed: the file is damaged");
  service.state = open("backup-receive");
  choose("backup:receive");
  poll({ ...IDLE, backup: { request: REQUEST, text: backupFile() } });
  choose("backup:cancel");
  expect(actions.replaceSettings).not.toHaveBeenCalled();
});

test("leaving the screen closes the page, also when its reply is still on the way", () => {
  const { unmount } = renderPane();
  service.state = open("backup-receive");
  choose("backup:receive");
  void act(() => drawer.set({ category: "about", expanded: true }));
  expect(service.calls).toEqual(["backup/receive", "import/stop"]);
  poll({ ...IDLE, backup: { request: REQUEST, text: backupFile() } });
  expect(service.calls).toHaveLength(2);

  void act(() => drawer.set({ category: "data", expanded: true }));
  service.calls = [];
  service.hold = true;
  service.state = open("backup-send");
  choose("backup:send");
  void act(() => drawer.set({ category: "data", expanded: false }));
  void act(() => service.held?.());
  expect(service.calls).toEqual(["backup/send", "import/stop"]);
  unmount();
});

test("reset takes two different buttons, and the first one cancels", () => {
  renderPane();
  choose("data-reset");
  expect(actions.resetLauncher).not.toHaveBeenCalled();
  choose("data-reset");
  expect(button("data-reset-confirm")).toBeNull();
  choose("data-reset");
  choose("data-reset-confirm");
  expect(actions.resetLauncher).toHaveBeenCalledTimes(1);
});

test("a different page found open is closed, not left listening", () => {
  renderPane();
  service.state = open("backup-receive");
  choose("backup:receive");
  const other = open("backup-send");
  poll({ ...other, import: other.import && { ...other.import, request: REQUEST + 1 } });
  expect(service.calls.slice(-1)).toEqual(["import/stop"]);
  expect(document.body.textContent).toContain("closed without a file");
});
