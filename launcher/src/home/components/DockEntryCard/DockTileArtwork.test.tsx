import { act, fireEvent } from "@testing-library/preact";
import { Gamepad2 } from "lucide-preact";
import { expect, test } from "vitest";

import { renderWithEnglish } from "../../../test/renderWithEnglish";

import { DockTileArtwork } from "./DockTileArtwork";

const PICTURE = "file:///opt/own/icon-1.png";
const NAME = "PS5";

test("a dock tile keeps its built-in look until its own picture loads, and if the picture fails", async () => {
  const render = () => renderWithEnglish(<DockTileArtwork icon={Gamepad2} label={NAME} customIcon={PICTURE} />);
  const image = (view: ReturnType<typeof render>) =>
    view.container.querySelector<HTMLImageElement>("[data-dock-custom-icon]");

  const loaded = render();
  expect(loaded.container.textContent).toBe(NAME);
  await act(() => {
    fireEvent.load(image(loaded) as HTMLImageElement);
  });
  expect(loaded.container.textContent).toBe("");
  expect(image(loaded)?.style.display).toBe("");
  loaded.unmount();

  const failed = render();
  await act(() => {
    fireEvent.error(image(failed) as HTMLImageElement);
  });
  expect(failed.container.textContent).toBe(NAME);
  expect(image(failed)).toBeNull();
});
