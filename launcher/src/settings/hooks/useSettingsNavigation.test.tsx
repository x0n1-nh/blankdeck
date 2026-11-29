import { act } from "@testing-library/preact";
import { createRef } from "preact";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { launcherConfig } from "../../launcherConfig";
import { createInputScope } from "../../shared/input/createInputScope";
import { createNavigation } from "../../shared/navigation/createNavigation";
import { focusControl } from "../../shared/navigation/focusControl";
import { createStore } from "../../shared/state/createStore";
import { renderWithEnglish } from "../../test/renderWithEnglish";
import { ChoiceOption } from "../components/ChoiceOption/ChoiceOption";
import { enterSection } from "../layout/categories";

import { useSettingsNavigation } from "./useSettingsNavigation";

const { KEY } = launcherConfig;
const SPACE = 32;
const navigation = createNavigation(focusControl);
let press: (code: number) => void = () => undefined;
const environment = {
  navigation,
  bridge: {
    inputScope: createInputScope(),
    close: () => undefined,
    register(handlers: { keydown(code: number, event: { preventDefault(): void }): void }) {
      press = (code) => void act(() => handlers.keydown(code, { preventDefault: () => undefined }));
      return () => undefined;
    },
  },
  services: { config: launcherConfig },
  settings: {},
  root: createRef<HTMLDivElement>(),
  drawer: createStore<{ category: string; expanded: boolean; iconTarget?: string }>({
    category: "wallpaper",
    expanded: false,
  }),
  categoryMenu: createRef<HTMLDivElement>(),
  categoryContent: createRef<HTMLDivElement>(),
  categoryScroll: createRef<HTMLDivElement>(),
  panes: new Map(),
};
vi.mock("./useSettingsEnvironment", () => ({ useSettingsEnvironment: () => environment }));

// jsdom has no layout: every control counts as visible unless an ancestor is hidden.
beforeAll(() => {
  Object.defineProperties(HTMLElement.prototype, {
    offsetParent: {
      configurable: true,
      get(this: HTMLElement) {
        return this.closest("[hidden]") ? null : document.body;
      },
    },
    offsetHeight: { configurable: true, get: () => 50 },
    // One control under the other, in document order.
    offsetTop: {
      configurable: true,
      get(this: HTMLElement) {
        return [...document.querySelectorAll("[data-key]")].indexOf(this) * 100;
      },
    },
  });
});
afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, "offsetParent");
  Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
  Reflect.deleteProperty(HTMLElement.prototype, "offsetTop");
});

// Every test starts on the sidebar, as the hook does when Settings opens.
beforeEach(() => environment.drawer.set({ category: "wallpaper", expanded: false }));

const INVENTORY = {} as Parameters<typeof useSettingsNavigation>[1];

interface PanelProps {
  // While the minimal layout is chosen, "optional" is in a hidden field.
  readonly homeLayout?: string;
  readonly names: readonly string[];
  onSelect(name: string): void;
}

const Panel = ({ names, homeLayout = "standard", onSelect }: PanelProps) => {
  useSettingsNavigation(true, { ...INVENTORY, homeLayout });
  return (
    <>
      {names.map((name) => (
        <div key={name} hidden={name === "optional" && homeLayout === "minimal"}>
          <ChoiceOption id={name} onSelect={() => onSelect(name)}>
            {name}
          </ChoiceOption>
        </div>
      ))}
    </>
  );
};

test("when the highlighted control disappears, the next OK only shows the highlight (V-33)", () => {
  const onSelect = vi.fn();
  const { rerender } = renderWithEnglish(<Panel names={["gone", "next"]} onSelect={onSelect} />);
  // The hook opens on the sidebar; enter the section, as the user does.
  void act(() => environment.drawer.set({ category: "wallpaper", expanded: true }));
  void act(() => navigation.select("gone"));
  expect(document.querySelector("[data-focused=true]")?.textContent).toBe("gone");
  rerender(<Panel names={["next"]} onSelect={onSelect} />);
  expect(document.querySelector("[data-focused=true]")).toBeNull();

  press(KEY.ENTER);
  expect(onSelect).not.toHaveBeenCalled();
  const marked = document.querySelector("[data-focused=true]");
  expect(marked?.textContent).toBe("next");
  expect(document.activeElement).toBe(marked);

  press(KEY.ENTER);
  expect(onSelect.mock.calls).toEqual([["next"]]);
});

// Renders the panel, highlights one control and removes it, so that nothing is highlighted.
const loseHighlight = (onSelect: (name: string) => void, expanded: boolean) => {
  const { rerender } = renderWithEnglish(<Panel names={["gone", "next"]} onSelect={onSelect} />);
  void act(() => environment.drawer.set({ category: "wallpaper", expanded }));
  void act(() => navigation.select("gone"));
  rerender(<Panel names={["next"]} onSelect={onSelect} />);
  expect(document.querySelector("[data-focused=true]")).toBeNull();
};

const expectHighlightOnly = () => {
  const marked = document.querySelector("[data-focused=true]");
  expect(marked?.textContent).toBe("next");
  expect(document.activeElement).toBe(marked);
};

test("in a section, Space without a highlight only shows it (V-45)", () => {
  const onSelect = vi.fn();
  loseHighlight(onSelect, true);

  press(SPACE);
  expect(onSelect).not.toHaveBeenCalled();
  expectHighlightOnly();

  press(SPACE);
  expect(onSelect.mock.calls).toEqual([["next"]]);
});

test.each([
  ["OK", KEY.ENTER],
  ["Space", SPACE],
])("on the sidebar, %s without a highlight only shows it (V-45)", (_name, code) => {
  const onSelect = vi.fn();
  loseHighlight(onSelect, false);

  press(code);
  expect(onSelect).not.toHaveBeenCalled();
  expect(environment.drawer.getSnapshot().expanded).toBe(false);
  expectHighlightOnly();

  // With the highlight shown, the same key opens the section.
  press(code);
  expect(environment.drawer.getSnapshot().expanded).toBe(true);
});

test("a layout that hides or returns Appearance fields is measured again", () => {
  const onSelect = vi.fn();
  const view = (homeLayout: string) => (
    <Panel names={["first", "optional", "last"]} homeLayout={homeLayout} onSelect={onSelect} />
  );
  const { rerender } = renderWithEnglish(view("standard"));
  void act(() => environment.drawer.set({ category: "wallpaper", expanded: true }));
  const afterDown = () => {
    void act(() => navigation.select("first"));
    // Measures the current screen before the next change.
    press(KEY.DOWN);
    return navigation.getSnapshot();
  };
  expect(afterDown()).toBe("optional");
  rerender(view("minimal"));
  expect(afterDown()).toBe("last");
  rerender(view("standard"));
  expect(afterDown()).toBe("optional");
});

test("entering the section opened from Home keeps the chosen app; another section starts without it", () => {
  renderWithEnglish(<Panel names={["only"]} onSelect={() => undefined} />);
  for (const key of [KEY.ENTER, KEY.RIGHT]) {
    void act(() => environment.drawer.set({ category: "apps", expanded: false, iconTarget: "one.app" }));
    void act(() => navigation.select("only"));
    press(key);
    expect(environment.drawer.getSnapshot()).toEqual({ category: "apps", expanded: true, iconTarget: "one.app" });
  }
  expect(enterSection({ category: "apps", expanded: false, iconTarget: "one.app" }, "wallpaper")).toEqual({
    category: "wallpaper",
    expanded: true,
  });
});
