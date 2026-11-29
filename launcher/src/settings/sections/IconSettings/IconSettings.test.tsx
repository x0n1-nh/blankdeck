import { act, fireEvent } from "@testing-library/preact";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { launcherConfig } from "../../../launcherConfig";
import type { WallpaperServiceState } from "../../../platform/tizen/createWallpaperPlatform";
import { DEFAULT_SETTINGS } from "../../../services/preferences/defaults";
import { InputScopeContext } from "../../../shared/input/context";
import { createInputScope } from "../../../shared/input/createInputScope";
import { createNavigation } from "../../../shared/navigation/createNavigation";
import { createStore } from "../../../shared/state/createStore";
import { renderWithEnglish } from "../../../test/renderWithEnglish";
import type { SettingsDrawerState } from "../../layout/categories";

import { IconSettings } from "./IconSettings";

const POLL_MS = 2000;
const REQUEST = 7;
const APPS = [
  { id: "app.one", name: "One" },
  { id: "app.two", name: "Two" },
];
const picture = (number: number) => ({ file: `icon-${number}.png`, uri: `file:///d/icon-${number}.png` });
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
const OPEN: WallpaperServiceState = {
  ...IDLE,
  import: { kind: "icon", expiresAt: Date.now() + 600000, pin: "123456", port: 47791, request: REQUEST },
};

const service = { state: IDLE, calls: [] as string[], slowCopy: false, held: null as (() => void) | null };
const usb = vi.fn((done: (files: { name: string; path: string }[]) => void, extension: RegExp) =>
  done(
    [
      { name: "logo.png", path: "usb/logo.png" },
      { name: "clip.mp4", path: "usb/clip.mp4" },
    ].filter((file) => extension.test(file.name)),
  ),
);
const wallpaper = {
  address: (done: (ip: string | null) => void) => done("192.0.2.5"),
  call: (action: string, _params: Record<string, string>, done: (state: WallpaperServiceState | null) => void) => {
    service.calls.push(action);
    done(service.state);
  },
  listUsb: usb,
  removeFile: vi.fn(),
  copyIconFromUsb: (_file: unknown, done: (image: ReturnType<typeof picture>) => void) => {
    if (service.slowCopy) {
      service.held = () => done(picture(9));
    } else {
      done(picture(9));
    }
  },
};
const actions = { setCustomIcon: vi.fn(), clearCustomIcon: vi.fn() };
const drawer = createStore<SettingsDrawerState>({ category: "apps", expanded: true, iconTarget: "app.one" });
const settings = createStore({ ...DEFAULT_SETTINGS, customIcons: { "app.two": picture(2) } });
const environment = {
  navigation: createNavigation(() => undefined),
  actions,
  drawer,
  settings,
  services: {
    wallpaper,
    config: launcherConfig,
    describeApp: (app: { name: string }) => ({ title: app.name, artwork: [] }),
  },
};
vi.mock("../../hooks/useSettingsEnvironment", () => ({ useSettingsEnvironment: () => environment }));

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(service, { state: IDLE, calls: [], slowCopy: false, held: null });
  actions.setCustomIcon.mockClear();
  actions.clearCustomIcon.mockClear();
  drawer.set({ category: "apps", expanded: true, iconTarget: "app.one" });
});
afterEach(() => vi.useRealTimers());

const renderPane = () => {
  const scope = createInputScope({ modal: true, handle: () => "native" as const, onCancel: () => undefined });
  return renderWithEnglish(
    <InputScopeContext.Provider value={scope}>
      <IconSettings active apps={APPS} />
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

test("only this request's picture becomes the chosen app's icon, and the page is cleared", () => {
  renderPane();
  expect(service.calls).toEqual([]);
  service.state = OPEN;
  choose("app-icon:import");
  expect(service.calls).toEqual(["icon/receive"]);
  expect(document.body.textContent).toContain("123456");
  poll({ ...OPEN, icon: { ...picture(1), request: REQUEST - 1 } });
  expect(actions.setCustomIcon).not.toHaveBeenCalled();
  poll({ ...IDLE, icon: { ...picture(3), request: REQUEST } });
  expect(actions.setCustomIcon).toHaveBeenCalledExactlyOnceWith("app.one", picture(3));
  expect(service.calls.slice(-1)).toEqual(["import/stop"]);
});

test("leaving the page closes it, and a later picture changes nothing", () => {
  renderPane();
  service.state = OPEN;
  choose("app-icon:import");
  void act(() => drawer.set({ category: "wallpaper", expanded: true }));
  expect(service.calls).toEqual(["icon/receive", "import/stop"]);
  poll({ ...IDLE, icon: { ...picture(3), request: REQUEST } });
  expect(actions.setCustomIcon).not.toHaveBeenCalled();
});

test("USB offers pictures only; the chosen one becomes the icon", () => {
  renderPane();
  choose("app-icon:usb");
  expect(button("app-icon:usb:usb/clip.mp4")).toBeNull();
  choose("app-icon:usb:usb/logo.png");
  expect(actions.setCustomIcon).toHaveBeenCalledExactlyOnceWith("app.one", picture(9));
});

test("a USB copy that ends after leaving the page is deleted, not applied", () => {
  renderPane();
  service.slowCopy = true;
  choose("app-icon:usb");
  choose("app-icon:usb:usb/logo.png");
  void act(() => drawer.set({ category: "data", expanded: true }));
  void act(() => service.held?.());
  expect(actions.setCustomIcon).not.toHaveBeenCalled();
  expect(wallpaper.removeFile).toHaveBeenCalledExactlyOnceWith("icon-9.png");
});

test("without a chosen app the page explains where to start and lists only apps with their own icon", () => {
  drawer.set({ category: "apps", expanded: true });
  renderPane();
  expect(document.body.textContent).toContain("hold OK on the app");
  expect(button("app-icon:import")).toBeNull();
  expect(document.body.textContent).toContain("Two");
  expect(document.body.textContent).not.toContain("One");
  choose("app-icon:restore:app.two");
  expect(actions.clearCustomIcon).toHaveBeenCalledExactlyOnceWith("app.two");
});

test("PS5, an input and a web link can be chosen; a removed web link cannot", () => {
  settings.set({ ...settings.getSnapshot(), webLinks: [{ id: "w1", name: "Rai", url: "https://rai.it" }] });
  for (const [target, name] of [
    ["__ps5", "PS5"],
    ["__in.HDMI.2", "HDMI 2"],
    ["__web.w1", "Rai"],
  ]) {
    drawer.set({ category: "apps", expanded: true, iconTarget: target });
    const view = renderPane();
    expect(document.body.textContent, target).toContain(name);
    expect(button("app-icon:import"), target).not.toBeNull();
    view.unmount();
  }
  drawer.set({ category: "apps", expanded: true, iconTarget: "__web.gone" });
  renderPane();
  expect(button("app-icon:import")).toBeNull();
});
