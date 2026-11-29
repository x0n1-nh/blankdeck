import { act, fireEvent, screen } from "@testing-library/preact";
import postcss, { type Rule } from "postcss";
import { expect, test, vi } from "vitest";

import { launcherConfig } from "../../../../launcherConfig";
import type { UsbImage } from "../../../../platform/tizen/createWallpaperPlatform";
import { InputScopeContext } from "../../../../shared/input/context";
import { createInputScope } from "../../../../shared/input/createInputScope";
import { createNavigation } from "../../../../shared/navigation/createNavigation";
import { renderWithEnglish } from "../../../../test/renderWithEnglish";
import controlGroup from "../../../components/ControlGroup/ControlGroup.module.css";
import type { SettingsSectionProps } from "../../../types";

import { CustomImageSettings } from "./CustomImageSettings";
import panel from "./CustomImageSettings.module.css";

// jsdom has no grid layout. This applies the real stylesheet rules to the rendered USB grid and places the
// items as CSS auto-placement does in a three-column grid.
const COLUMNS = 3;
const FULL_ROW = "1 / -1";

const files = { names: [] as string[] };
const wallpaper = {
  address: () => undefined,
  call: (_action: string, _params: unknown, done: (state: null) => void) => done(null),
  copyFromUsb: (_image: UsbImage, done: (image: null) => void) => done(null),
  listUsb: (done: (images: readonly UsbImage[]) => void) =>
    done(files.names.map((name) => ({ name, path: "usb/" + name }))),
};
const navigation = createNavigation(() => undefined);
vi.mock("../../../hooks/useSettingsEnvironment", () => ({
  useSettingsEnvironment: () => ({ navigation, services: { config: launcherConfig, wallpaper } }),
}));

const specificity = (selector: string) =>
  (selector.match(/\.[\w-]+|\[[^\]]*\]|:(?:nth-[\w-]+|last-child|last-of-type)/g) || []).length * 100 +
  (selector.match(/(?:^|[\s>])[a-z]+/g) || []).length;

// The grid-column declarations of a CSS module, with nesting flattened and runtime class names.
const columnRules = (css: string, classes: Readonly<Record<string, string>>) => {
  const found: { selector: string; value: string }[] = [];
  postcss.parse(css).walkDecls("grid-column", (declaration) => {
    let selector = "";
    for (let node = declaration.parent as Rule | undefined; node?.selector; node = node.parent as Rule) {
      selector = node.selector.trim() + (selector ? " " + selector : "");
    }
    found.push({
      selector: selector.replace(/\.([A-Za-z][\w-]*)/g, (_match, name: string) => "." + classes[name]),
      value: declaration.value,
    });
  });
  return found;
};

// The launcher's type settings have no Node types, and Vitest does not return CSS source from an import.
const { readFileSync } = await vi.importActual<{ readFileSync(path: string, encoding: "utf8"): string }>("node:fs");
const SETTINGS = "launcher/src/settings/";
const rules = () => [
  ...columnRules(readFileSync(SETTINGS + "components/ControlGroup/ControlGroup.module.css", "utf8"), controlGroup),
  ...columnRules(
    readFileSync(SETTINGS + "sections/backgrounds/CustomImageSettings/CustomImageSettings.module.css", "utf8"),
    panel,
  ),
];

const declaredColumn = (item: HTMLElement) =>
  item.style.gridColumn ||
  rules()
    .filter((rule) => item.matches(rule.selector))
    .sort((left, right) => specificity(left.selector) - specificity(right.selector))
    .pop()?.value ||
  "auto";

// The column of every button in the USB grid, by button text.
const buttonColumns = () => {
  const group = document.querySelector("#custom-image-usb") as HTMLElement;
  const columns: Record<string, number> = {};
  let next = 1;
  for (const item of Array.from(group.children) as HTMLElement[]) {
    const declared = declaredColumn(item);
    if (declared === FULL_ROW) {
      next = COLUMNS + 1;
      continue;
    }
    const automatic = next > COLUMNS ? 1 : next;
    const column = declared === "auto" ? automatic : Number(declared);
    next = column + 1;
    if (item.hasAttribute("data-key")) {
      columns[item.textContent || ""] = column;
    }
  }
  return columns;
};

test("the USB result row does not move any file button to another column (V-31)", () => {
  const scope = createInputScope({ modal: true, handle: () => "native" as const, onCancel: () => undefined });
  const settings = { wallpaperBlur: 0, wallpaperBrightness: 100, wallpaperFit: "cover" };
  for (let count = 1; count <= 7; count++) {
    files.names = Array.from({ length: count }, (_value, index) => "file" + index + ".jpg");
    const view = renderWithEnglish(
      <InputScopeContext.Provider value={scope}>
        <CustomImageSettings
          settings={settings as unknown as SettingsSectionProps["settings"]}
          actions={{} as SettingsSectionProps["actions"]}
          active={false}
        />
      </InputScopeContext.Provider>,
    );
    void act(() => void fireEvent.click(screen.getByRole("button", { name: "Find files on USB" })));
    const without = buttonColumns();
    // With no result row, the last row of buttons ends in the last column.
    expect(without[files.names[count - 1]]).toBe(COLUMNS);
    for (const name of files.names) {
      void act(() => void fireEvent.click(screen.getByRole("button", { name })));
      const status = screen.getByRole("status");
      expect(buttonColumns(), count + " files, chosen " + name).toEqual(without);
      // Still right under the chosen file: after it, with less than one row of buttons in between (V-28).
      const buttons = Array.from(document.querySelectorAll("#custom-image-usb > [data-key]"));
      const above = buttons.filter(
        (button) => status.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_PRECEDING,
      ).length;
      const chosen = files.names.indexOf(name) + 1;
      expect(above).toBeGreaterThan(chosen);
      expect(above - 1 - chosen).toBeLessThan(COLUMNS);
    }
    view.unmount();
  }
});
