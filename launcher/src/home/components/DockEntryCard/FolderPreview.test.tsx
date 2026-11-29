import { act, fireEvent } from "@testing-library/preact";
import { expect, test } from "vitest";

import type { SettingsSnapshot } from "../../../contracts/preferences";
import { launcherConfig } from "../../../launcherConfig";
import { createStore } from "../../../shared/state/createStore";
import { renderWithEnglish } from "../../../test/renderWithEnglish";
import { createCardEnvironment } from "../../test/createCardEnvironment";
import type { HomeEnvironment } from "../../types";

import { FolderPreview } from "./FolderPreview";

const APP_NAME = "Tube";

test("a folder card previews its first four entries; an app shows its letter until its icon loads", async () => {
  const env = createCardEnvironment("app:__folder.f1");
  const home = Object.assign(env, {
    settings: createStore({ webLinks: [], inputNames: {}, customIcons: {} } as unknown as SettingsSnapshot),
    runtime: { ...env.runtime, config: launcherConfig },
    inventory: createStore({ apps: [{ id: "tube", name: APP_NAME }], inputs: [], items: [], ready: true }),
    describe: () => ({ appIcon: "package.png", artwork: ["store.png", "package.png"], title: APP_NAME }),
  }) as unknown as HomeEnvironment;
  const view = renderWithEnglish(<FolderPreview env={home} items={["tube", "__ps5", "__web.a", "__web.b", "fifth"]} />);
  const cells = view.container.querySelectorAll("[data-folder-preview-item]");
  expect(cells).toHaveLength(4);
  expect(cells[0].textContent).toBe("T");
  expect(cells[1].querySelector("svg")).toBeTruthy();
  const image = cells[0].querySelector("img") as HTMLImageElement;
  expect(image.getAttribute("src"), "the image the dock card shows, not the package icon").toBe("store.png");
  await act(() => {
    fireEvent.load(image);
  });
  expect(cells[0].textContent).toBe("");
  expect(image.style.display).toBe("");
});

test("an app that is not known yet shows no letter from its ID, and a failed image falls back like the dock card", async () => {
  const env = createCardEnvironment("app:__folder.f1");
  const home = Object.assign(env, {
    settings: createStore({ webLinks: [], inputNames: {}, customIcons: {} } as unknown as SettingsSnapshot),
    runtime: { ...env.runtime, config: launcherConfig },
    inventory: createStore({ apps: [{ id: "tube", name: APP_NAME }], inputs: [], items: [], ready: false }),
    describe: () => ({ appIcon: "package.png", artwork: ["store.png", "package.png"], title: APP_NAME }),
  }) as unknown as HomeEnvironment;
  const view = renderWithEnglish(<FolderPreview env={home} items={["3201.unknown", "tube"]} />);
  const cells = view.container.querySelectorAll("[data-folder-preview-item]");
  expect(cells[0].textContent).toBe("");
  const source = () => cells[1].querySelector("img")?.getAttribute("src");
  await act(() => {
    fireEvent.error(cells[1].querySelector("img") as HTMLImageElement);
  });
  expect(source()).toBe("package.png");
});
