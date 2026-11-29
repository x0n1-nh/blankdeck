import { act } from "@testing-library/preact";
import { expect, test, vi } from "vitest";

import { mountBackgrounds } from "./mountBackgrounds";

test("changing a video wallpaper's look keeps its element, so the video does not start over", async () => {
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  const layer = document.body.appendChild(document.createElement("div"));
  const runtime = {
    inputs: { getSnapshot: () => ({ playback: "idle" }) },
    settings: { getSnapshot: () => ({ performanceMode: false }) },
  } as unknown as Parameters<typeof mountBackgrounds>[1];
  const backgrounds = mountBackgrounds(layer, runtime);
  const show = (uri: string, brightness: number) =>
    act(() => {
      backgrounds.bridge.apply("custom-image", 1, undefined, undefined, { uri, brightness, fit: "cover", blur: 0 });
    });
  await show("file:///d/wallpaper-1.mp4", 80);
  const first = layer.querySelector("video");
  await show("file:///d/wallpaper-1.mp4", 40);
  expect(first).toBeTruthy();
  expect(layer.querySelector("video")).toBe(first);
  await show("file:///d/wallpaper-2.mp4", 40);
  expect(layer.querySelector("video")).not.toBe(first);
  backgrounds.dispose();
  vi.restoreAllMocks();
});
