import { expect, test } from "vitest";

import { messageScrollShift } from "./messageScrollShift";

// The scroll area measured on the TV (TESTING.md §9, UI-2).
const VIEW = { top: 241, bottom: 925 };

test("a message below or above the visible area is brought into it", () => {
  expect(messageScrollShift(VIEW, { top: 900, bottom: 940 }, { top: 820, bottom: 880 })).toBe(45);
  expect(messageScrollShift(VIEW, { top: 220, bottom: 246 }, { top: 300, bottom: 360 })).toBe(-31);
  expect(messageScrollShift(VIEW, { top: 600, bottom: 640 }, { top: 500, bottom: 560 })).toBe(0);
});

test("showing the message never pushes the focused control out of view", () => {
  expect(messageScrollShift(VIEW, { top: 1500, bottom: 1540 }, { top: 300, bottom: 360 })).toBe(49);
  expect(messageScrollShift(VIEW, { top: 61, bottom: 87 }, { top: 830, bottom: 890 })).toBe(-5);
});
