// The same room that Settings leaves around a focused control.
const TOP_ROOM = 10;
const BOTTOM_ROOM = 30;

interface Edges {
  readonly bottom: number;
  readonly top: number;
}

// How far to scroll so that a result message shows too, never pushing the focused control out of view.
export const messageScrollShift = (view: Edges, message: Edges, focused: Edges) => {
  const lowest = view.bottom - BOTTOM_ROOM;
  const highest = view.top + TOP_ROOM;
  if (message.bottom > lowest) {
    return Math.max(0, Math.min(message.bottom - lowest, focused.top - highest));
  }
  if (message.top < highest) {
    return -Math.max(0, Math.min(highest - message.top, lowest - focused.bottom));
  }
  return 0;
};
