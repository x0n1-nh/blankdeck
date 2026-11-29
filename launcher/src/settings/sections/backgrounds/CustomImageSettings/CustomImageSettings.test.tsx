import { act, fireEvent, screen } from "@testing-library/preact";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { CustomImage } from "../../../../contracts/preferences";
import { launcherConfig } from "../../../../launcherConfig";
import type { UsbImage, WallpaperServiceState } from "../../../../platform/tizen/createWallpaperPlatform";
import { InputScopeContext } from "../../../../shared/input/context";
import { createInputScope } from "../../../../shared/input/createInputScope";
import { createNavigation } from "../../../../shared/navigation/createNavigation";
import { renderWithEnglish } from "../../../../test/renderWithEnglish";
import type { SettingsSectionProps } from "../../../types";

import { CustomImageSettings } from "./CustomImageSettings";

const POLL_MS = 2000;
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
const IN_USE: CustomImage = { file: "wallpaper-1.png", uri: "file:///data/wallpaper-1.png" };
const UPLOAD: CustomImage = { file: "wallpaper-9.png", uri: "file:///data/wallpaper-9.png" };
const USB_PICTURE: CustomImage = { file: "wallpaper-5.jpg", uri: "file:///data/wallpaper-5.jpg" };
const openImport = (request: number) => ({ expiresAt: Date.now() + 600000, pin: "123456", port: 47791, request });

// The on-TV service as the panel sees it: every call answers with the state the test sets.
const service = {
  state: IDLE,
  calls: [] as string[],
  removed: [] as string[],
  usbDone: null as ((image: CustomImage | null) => void) | null,
  usbFiles: ["beach.jpg"],
  // While set, replies are kept here instead of being delivered at once.
  held: null as (() => void)[] | null,
};
const wallpaper = {
  address: (done: (ip: string | null) => void) => done("192.0.2.5"),
  call: (action: string, _params: Record<string, string>, done: (state: WallpaperServiceState | null) => void) => {
    service.calls.push(action);
    const reply = service.state;
    if (service.held && (action === "download" || action === "import/start")) {
      service.held.push(() => done(reply));
    } else {
      done(reply);
    }
  },
  copyFromUsb: (_image: UsbImage, done: (image: CustomImage | null) => void) => {
    service.usbDone = done;
  },
  listUsb: (done: (images: readonly UsbImage[]) => void) =>
    done(service.usbFiles.map((name) => ({ name, path: "usb/" + name }))),
  removeFile: (file: string) => service.removed.push(file),
  removeFiles: () => undefined,
};
const navigation = createNavigation(() => undefined);
vi.mock("../../../hooks/useSettingsEnvironment", () => ({
  useSettingsEnvironment: () => ({ navigation, services: { config: launcherConfig, wallpaper } }),
}));

beforeEach(() => {
  vi.useFakeTimers();
  service.state = IDLE;
  service.calls = [];
  service.usbDone = null;
  service.removed = [];
  service.usbFiles = ["beach.jpg"];
  service.held = null;
});
afterEach(() => vi.useRealTimers());

const renderPanel = (background = "custom-image") => {
  const actions = {
    adjustWallpaper: vi.fn(),
    clearCustomImage: vi.fn(),
    setCustomImage: vi.fn(),
    setWallpaperFit: vi.fn(),
  };
  const settings = {
    background,
    customImage: IN_USE,
    wallpaperBlur: 0,
    wallpaperBrightness: 100,
    wallpaperFit: "cover",
  } as unknown as SettingsSectionProps["settings"];
  const scope = createInputScope({ modal: true, handle: () => "native" as const, onCancel: () => undefined });
  const ui = (current: SettingsSectionProps["settings"]) => (
    <InputScopeContext.Provider value={scope}>
      <CustomImageSettings settings={current} actions={actions as unknown as SettingsSectionProps["actions"]} active />
    </InputScopeContext.Provider>
  );
  const { unmount, rerender } = renderWithEnglish(ui(settings));
  // The saved settings change as the real action would change them.
  const changeBackground = (next: string) => rerender(ui({ ...settings, background: next }));
  return { ...actions, unmount, changeBackground };
};
// The service changes, then the panel's next poll sees it.
const poll = (state: WallpaperServiceState) => {
  service.state = state;
  void act(() => {
    vi.advanceTimersByTime(POLL_MS);
  });
};

test("after a refused upload the panel keeps waiting and applies the next picture sent to the same import", () => {
  const actions = renderPanel();
  service.state = { ...IDLE, import: openImport(5) };
  fireEvent.click(screen.getByRole("button", { name: "Start import" }));

  poll({ ...IDLE, import: openImport(5), errorRequest: 5, lastError: "image resolution too large" });
  expect(screen.getByRole("status").textContent).toMatch(/could not be used/);

  poll({ ...IDLE, received: { ...UPLOAD, request: 5 } });
  expect(actions.setCustomImage).toHaveBeenCalledWith(UPLOAD);
  expect(screen.getByRole("status").textContent).toMatch(/new file is your wallpaper/);
});

test("choosing a USB picture closes the import and no later upload replaces it", () => {
  const actions = renderPanel();
  service.state = { ...IDLE, import: openImport(5) };
  fireEvent.click(screen.getByRole("button", { name: "Start import" }));
  fireEvent.click(screen.getByRole("button", { name: "Find files on USB" }));
  fireEvent.click(screen.getByRole("button", { name: "beach.jpg" }));
  expect(service.calls).toContain("import/stop");

  // An upload had arrived during the copy; the USB cleanup deletes it, so it must never be applied.
  void act(() => service.usbDone?.(USB_PICTURE));
  poll({ ...IDLE, import: openImport(5), received: { ...UPLOAD, request: 5 } });
  expect(actions.setCustomImage.mock.calls).toEqual([[USB_PICTURE]]);
});

const statusField = () => screen.getByRole("status").closest("[data-settings-field]");
const fieldOf = (button: string) => screen.getByRole("button", { name: button }).closest("[data-settings-field]");
const typeAddress = (url: string) => {
  const input = screen.getByRole("textbox");
  fireEvent.input(input, { target: { value: url } });
  // preact/compat listens for focusout where the component says onBlur.
  fireEvent.focusOut(input);
};

test("a result message is shown in the field whose action was last used (UI-2)", () => {
  renderPanel();
  typeAddress("https://example.com/a.jpg");
  service.state = { ...IDLE, busy: true, download: 3, request: 3 };
  fireEvent.click(screen.getByRole("button", { name: "Download" }));
  expect(statusField()).toBe(fieldOf("Download"));
  poll({ ...IDLE, errorRequest: 3, request: 3 });
  expect(screen.getByRole("status").textContent).toMatch(/could not be used/);
  expect(statusField()).toBe(fieldOf("Download"));

  service.state = { ...IDLE, import: openImport(4), request: 4 };
  fireEvent.click(screen.getByRole("button", { name: "Start import" }));
  poll({ ...IDLE, received: { ...UPLOAD, request: 4 } });
  expect(statusField()).toBe(fieldOf("Start import"));

  fireEvent.click(screen.getByRole("button", { name: "Find files on USB" }));
  fireEvent.click(screen.getByRole("button", { name: "beach.jpg" }));
  void act(() => service.usbDone?.(null));
  expect(statusField()).toBe(fieldOf("Find files on USB"));

  fireEvent.click(screen.getByRole("button", { name: "Delete image" }));
  expect(statusField()).toBe(fieldOf("Delete image"));
});

test("reset ends the wait: nothing received later replaces the original wallpaper (V-19)", () => {
  const actions = renderPanel();
  service.state = { ...IDLE, import: openImport(5), request: 5 };
  fireEvent.click(screen.getByRole("button", { name: "Start import" }));
  // A reply sent before the reset took effect still lists the import: the panel must not rely on the reply.
  fireEvent.click(screen.getByRole("button", { name: "Delete image" }));
  poll({ ...IDLE, errorRequest: 5, received: { ...UPLOAD, request: 5 }, request: 5 });
  expect(actions.setCustomImage).not.toHaveBeenCalled();
  expect(screen.getByRole("status").textContent).toMatch(/original wallpaper is back/);
});

test("a download refused at once does not end the wait for an open import (V-22, V-24)", () => {
  const actions = renderPanel();
  service.state = { ...IDLE, import: openImport(5), request: 5 };
  fireEvent.click(screen.getByRole("button", { name: "Start import" }));
  typeAddress("http://example.com:8080/x");
  service.state = { ...IDLE, import: openImport(5), errorRequest: 6, request: 6 };
  fireEvent.click(screen.getByRole("button", { name: "Download" }));
  expect(screen.getByRole("status").textContent).toMatch(/could not be used/);

  poll({ ...IDLE, errorRequest: 6, received: { ...UPLOAD, request: 5 }, request: 6 });
  expect(actions.setCustomImage).toHaveBeenCalledWith(UPLOAD);
});

test("a USB copy or a reply that ends after a reset changes nothing (V-26)", () => {
  const actions = renderPanel();
  fireEvent.click(screen.getByRole("button", { name: "Find files on USB" }));
  fireEvent.click(screen.getByRole("button", { name: "beach.jpg" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete image" }));
  void act(() => service.usbDone?.(USB_PICTURE));
  expect(actions.setCustomImage).not.toHaveBeenCalled();
  expect(service.removed).toEqual([USB_PICTURE.file]);
  expect(screen.getByRole("status").textContent).toMatch(/original wallpaper is back/);

  fireEvent.click(screen.getByRole("button", { name: "beach.jpg" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete image" }));
  void act(() => service.usbDone?.(null));
  expect(screen.getByRole("status").textContent).toMatch(/original wallpaper is back/);

  typeAddress("https://example.com/a.jpg");
  service.held = [];
  service.state = { ...IDLE, busy: true, download: 3, request: 3 };
  fireEvent.click(screen.getByRole("button", { name: "Download" }));
  service.state = { ...IDLE, errorRequest: 3, request: 3 };
  fireEvent.click(screen.getByRole("button", { name: "Delete image" }));
  void act(() => service.held?.forEach((deliver) => deliver()));
  poll(service.state);
  expect(screen.getByRole("status").textContent).toMatch(/original wallpaper is back/);
});

test("the result of a USB choice is shown right under the chosen file, not after the whole list (V-28)", () => {
  service.usbFiles = ["a.jpg", "b.jpg", "c.jpg", "d.jpg", "e.jpg"];
  renderPanel();
  fireEvent.click(screen.getByRole("button", { name: "Find files on USB" }));
  fireEvent.click(screen.getByRole("button", { name: "b.jpg" }));
  void act(() => service.usbDone?.(null));
  const status = screen.getByRole("status");
  const follows = (name: string) =>
    Boolean(status.compareDocumentPosition(screen.getByRole("button", { name })) & Node.DOCUMENT_POSITION_PRECEDING);
  expect(follows("b.jpg")).toBe(true);
  expect(follows("c.jpg")).toBe(false);
  expect(statusField()).toBe(fieldOf("Find files on USB"));
});

// The control that shows the highlight and holds the page focus.
const focusedButton = () => {
  const marked = document.querySelector("[data-focused=true]");
  expect(document.activeElement).toBe(marked);
  return marked?.textContent;
};

test("the highlight stays when Start import becomes Cancel import, and when the import ends (UI-3)", () => {
  renderPanel();
  service.state = { ...IDLE, import: openImport(5), request: 5 };
  fireEvent.click(screen.getByRole("button", { name: "Start import" }));
  expect(focusedButton()).toBe("Cancel import");

  service.state = IDLE;
  fireEvent.click(screen.getByRole("button", { name: "Cancel import" }));
  expect(focusedButton()).toBe("Start import");

  service.state = { ...IDLE, import: openImport(6), request: 6 };
  fireEvent.click(screen.getByRole("button", { name: "Start import" }));
  poll({ ...IDLE, received: { ...UPLOAD, request: 6 }, request: 6 });
  expect(focusedButton()).toBe("Start import");
});

test("Delete image, which removes itself, moves the highlight to Start import (UI-3)", () => {
  renderPanel();
  fireEvent.click(screen.getByRole("button", { name: "Delete image" }));
  expect(focusedButton()).toBe("Start import");
});

test("Use as wallpaper, which removes itself, moves the highlight to Start import, not Delete image (V-33)", () => {
  const panel = renderPanel("borealis");
  panel.setCustomImage.mockImplementation(() => void panel.changeBackground("custom-image"));
  fireEvent.click(screen.getByRole("button", { name: "Use as wallpaper" }));
  expect(screen.queryByRole("button", { name: "Use as wallpaper" })).toBeNull();
  expect(focusedButton()).toBe("Start import");
});

test("leaving the personal-image type closes the import that the panel opened (V-27)", () => {
  const panel = renderPanel();
  service.state = { ...IDLE, import: openImport(5), request: 5 };
  fireEvent.click(screen.getByRole("button", { name: "Start import" }));
  service.calls = [];
  panel.unmount();
  expect(service.calls).toEqual(["import/stop"]);
});

test("an import whose start reply arrives after the panel was left is closed too (V-27)", () => {
  const panel = renderPanel();
  service.held = [];
  service.state = { ...IDLE, import: openImport(5), request: 5 };
  fireEvent.click(screen.getByRole("button", { name: "Start import" }));
  panel.unmount();
  service.calls = [];
  void act(() => service.held?.forEach((deliver) => deliver()));
  expect(service.calls).toEqual(["import/stop"]);
});

test("a panel that opened no import closes none when it is left (V-27)", () => {
  const panel = renderPanel();
  service.calls = [];
  panel.unmount();
  expect(service.calls).toEqual([]);
});
