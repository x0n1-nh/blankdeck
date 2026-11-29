import { render } from "@testing-library/preact";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { NO_VIDEO_TRIAL, VIDEO_RETRY_EVENT, VIDEO_TRIAL_FILE } from "../../shared/wallpaper/videoTrial";
import { createTestFiles } from "../../test/createTestFiles";

import {
  VIDEO_RETRY_DELAYS_MS,
  VIDEO_SETTLED_MS,
  VIDEO_START_TIMEOUT_MS,
  WallpaperVideoView,
} from "./WallpaperVideoView";

const URI = "file:///data/wallpaper-1.mp4";
const IMAGE = { uri: URI, fit: "cover", brightness: 60, blur: 0 } as const;
let hidden = false;
let files = createTestFiles();

beforeEach(() => {
  vi.useFakeTimers();
  files = createTestFiles();
  vi.stubGlobal("tizen", { filesystem: files.filesystem });
  hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const show = () => {
  const view = render(<WallpaperVideoView image={IMAGE} />);
  const video = view.container.querySelector("video") as HTMLVideoElement;
  const send = (type: string) => void video.dispatchEvent(new Event(type));
  const visibility = (next: boolean) => {
    hidden = next;
    document.dispatchEvent(new Event("visibilitychange"));
  };
  return { ...view, video, send, visibility };
};

const record = () => files.data.get(VIDEO_TRIAL_FILE) || "";

test("the record is in a file before the muted, looped video gets its source", () => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
    expect([record(), this.getAttribute("src"), this.muted, this.loop]).toEqual([URI, URI, true, true]);
    return Promise.resolve();
  });
  show();
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
});

test("the video shows once it plays, and playing for a while ends the trial", () => {
  const { video, send, container } = show();
  expect(video.style.opacity).toBe("0");
  send("playing");
  expect(video.style.opacity).toBe("1");
  vi.advanceTimersByTime(VIDEO_SETTLED_MS - 1);
  expect(record()).toBe(URI);
  vi.advanceTimersByTime(1);
  expect(record()).toBe(NO_VIDEO_TRIAL);
  expect((container.querySelector("[data-wallpaper-video] div") as HTMLElement).style.opacity).toBe("0.4");
});

test("the decoder is released when the launcher is hidden or the background leaves", () => {
  const { video, visibility, unmount } = show();
  visibility(true);
  expect(video.getAttribute("src")).toBeNull();
  expect(record()).toBe(NO_VIDEO_TRIAL);
  visibility(false);
  expect(video.getAttribute("src")).toBe(URI);
  unmount();
  expect(video.getAttribute("src")).toBeNull();
  expect(record()).toBe(NO_VIDEO_TRIAL);
});

test("a video that fails leaves the plain background", () => {
  const { video, send } = show();
  send("error");
  expect([video.getAttribute("src"), video.style.opacity]).toEqual([null, "0"]);
});

test("a video refused after another app is tried again, a limited number of times", () => {
  const { video, send } = show();
  for (const delay of VIDEO_RETRY_DELAYS_MS) {
    send("error");
    expect([video.getAttribute("src"), record()]).toEqual([null, NO_VIDEO_TRIAL]);
    vi.advanceTimersByTime(delay - 1);
    expect(video.getAttribute("src")).toBeNull();
    vi.advanceTimersByTime(1);
    expect([video.getAttribute("src"), record()], "recorded again before the retry").toEqual([URI, URI]);
  }
  send("error");
  vi.runAllTimers();
  expect(video.getAttribute("src"), "gives up").toBeNull();
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1 + VIDEO_RETRY_DELAYS_MS.length);
});

test("a video that keeps failing after it has played also stops being retried", () => {
  const { video, send } = show();
  for (let failure = 0; failure <= VIDEO_RETRY_DELAYS_MS.length; failure += 1) {
    send("playing");
    vi.advanceTimersByTime(VIDEO_SETTLED_MS);
    send("error");
    vi.runOnlyPendingTimers();
  }
  expect(video.getAttribute("src")).toBeNull();
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1 + VIDEO_RETRY_DELAYS_MS.length);
});

test("a video that never starts playing is released and tried again", () => {
  const { video, send } = show();
  vi.advanceTimersByTime(VIDEO_START_TIMEOUT_MS);
  expect(video.getAttribute("src")).toBeNull();
  vi.advanceTimersByTime(VIDEO_RETRY_DELAYS_MS[0]);
  expect(video.getAttribute("src")).toBe(URI);
  send("playing");
  vi.advanceTimersByTime(VIDEO_START_TIMEOUT_MS);
  expect([video.getAttribute("src"), video.style.opacity], "a playing video is left alone").toEqual([URI, "1"]);
});

test("hiding cancels a pending retry, and focus alone starts a stopped video", () => {
  const { video, send, visibility, unmount } = show();
  send("error");
  visibility(true);
  vi.runAllTimers();
  expect(video.getAttribute("src")).toBeNull();
  // The TV may bring the launcher back without a visibility event.
  hidden = false;
  window.dispatchEvent(new Event("focus"));
  window.dispatchEvent(new Event("focus"));
  expect(video.getAttribute("src")).toBe(URI);
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(2);
  send("error");
  unmount();
  vi.runAllTimers();
  expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(2);
});

test("a video that was starting when the launcher stopped waits for the user", () => {
  files.data.set(VIDEO_TRIAL_FILE, URI);
  const { video, visibility } = show();
  visibility(true);
  visibility(false);
  expect(video.getAttribute("src")).toBeNull();
  expect(record(), "the record stays").toBe(URI);
  files.data.set(VIDEO_TRIAL_FILE, "");
  window.dispatchEvent(new Event(VIDEO_RETRY_EVENT));
  expect(video.getAttribute("src")).toBe(URI);
});

test("without a record that can be written and read back, no video starts", () => {
  for (const broken of ["write", "read", "lost"] as const) {
    files = createTestFiles(broken);
    vi.stubGlobal("tizen", { filesystem: files.filesystem });
    const { video, unmount } = show();
    expect(video.getAttribute("src"), broken).toBeNull();
    unmount();
  }
  vi.stubGlobal("tizen", undefined);
  expect(show().video.getAttribute("src")).toBeNull();
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
});
