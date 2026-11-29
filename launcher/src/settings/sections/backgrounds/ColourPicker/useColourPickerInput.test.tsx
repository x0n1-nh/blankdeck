import { act } from "@testing-library/preact";
import type { ComponentProps } from "preact";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

import type { InputScope } from "../../../../contracts/remoteInput";
import { InputScopeContext } from "../../../../shared/input/context";
import { createInputScope } from "../../../../shared/input/createInputScope";
import { renderWithEnglish } from "../../../../test/renderWithEnglish";
import { SettingsControl } from "../../../components/SettingsControl/SettingsControl";
import { SettingsNavigationContext } from "../../../context";

import { useColourPickerInput } from "./useColourPickerInput";

vi.mock("../../../hooks/useSettingsEnvironment", () => ({
  useSettingsEnvironment: () => ({ actions: { closeColourPicker: () => undefined } }),
}));

// jsdom has no layout: every control counts as visible.
beforeAll(() => {
  Object.defineProperties(HTMLElement.prototype, {
    offsetParent: { configurable: true, get: () => document.body },
    offsetHeight: { configurable: true, get: () => 50 },
  });
});
afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, "offsetParent");
  Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
});

let picker: { scope: InputScope; navigation: ComponentProps<typeof SettingsNavigationContext.Provider>["value"] };
const Picker = ({ keys, onSelect }: { keys: readonly string[]; onSelect(key: string): void }) => {
  const { navigation, scope } = useColourPickerInput("solid");
  picker = { navigation, scope };
  return (
    <SettingsNavigationContext.Provider value={navigation}>
      {keys.map((key) => (
        <SettingsControl key={key} focusKey={key} onClick={() => onSelect(key)}>
          {key}
        </SettingsControl>
      ))}
    </SettingsNavigationContext.Provider>
  );
};

const confirm = () =>
  void act(() => {
    picker.scope.receive({
      action: "confirm",
      code: 13,
      nativeEvent: { preventDefault: () => undefined },
      phase: "down",
      repeat: false,
    });
  });

test("in the colour picker, OK after the highlighted control disappears only shows the highlight (V-33)", () => {
  const onSelect = vi.fn();
  const parent = createInputScope();
  const ui = (keys: readonly string[]) => (
    <InputScopeContext.Provider value={parent}>
      <Picker keys={keys} onSelect={onSelect} />
    </InputScopeContext.Provider>
  );
  const { rerender } = renderWithEnglish(ui(["colour:hue", "next"]));
  rerender(ui(["next"]));
  expect(document.querySelector("[data-focused=true]")).toBeNull();

  confirm();
  expect(onSelect).not.toHaveBeenCalled();
  expect(document.querySelector("[data-focused=true]")?.textContent).toBe("next");

  confirm();
  expect(onSelect.mock.calls).toEqual([["next"]]);
});
