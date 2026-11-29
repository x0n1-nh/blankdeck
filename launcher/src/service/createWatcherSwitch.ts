// Q65B fork: the owner's persistent off switch for the Watcher ("Safe Mode"). It is separate from the Home routing
// receipt. Only a missing file means "on" by itself: anything that cannot be read leaves the Watcher paused.
import type { HomePreference } from "./createHomeMode";

const SWITCH_KEY = "aerotizen.watcher-switch.v1";

export type WatcherSwitchStatus = "default" | "saved" | "unsaved" | "unreadable";
export interface WatcherSwitchState {
  readonly enabled: boolean;
  readonly status: WatcherSwitchStatus;
}

const parse = (text: string): boolean | null => {
  const value: unknown = JSON.parse(text);
  const enabled = value !== null && typeof value === "object" ? (value as { enabled?: unknown }).enabled : null;
  return typeof enabled === "boolean" ? enabled : null;
};

// `failed`: private storage exists but could not be opened. A TV without a file system has no `store` and no failure.
const createWatcherSwitch = (store: HomePreference | null, failed: boolean) => {
  const load = (): WatcherSwitchState => {
    if (failed) {
      return { enabled: false, status: "unreadable" };
    }
    if (!store) {
      return { enabled: true, status: "default" };
    }
    try {
      if (!store.exists(SWITCH_KEY)) {
        return { enabled: true, status: "default" };
      }
      const enabled = parse(store.getValue(SWITCH_KEY));
      return enabled === null ? { enabled: false, status: "unreadable" } : { enabled, status: "saved" };
    } catch {
      return { enabled: false, status: "unreadable" };
    }
  };
  let current = load();
  // True only after the value is read back.
  const write = (enabled: boolean) => {
    if (!store) {
      return false;
    }
    try {
      store.setValue(SWITCH_KEY, JSON.stringify({ enabled }));
      return parse(store.getValue(SWITCH_KEY)) === enabled;
    } catch {
      return false;
    }
  };
  return {
    read: () => current,
    // Off always applies at once. On applies only when it is saved, except on a TV without a file system.
    // `persist` false: apply in memory only.
    change(enabled: boolean, persist = true): WatcherSwitchState {
      if (persist && write(enabled)) {
        current = { enabled, status: "saved" };
        return current;
      }
      // The write may have landed although it could not be read back: do not leave "on" behind.
      if (enabled && !current.enabled) {
        write(false);
      }
      if (!enabled) {
        current = { enabled, status: "unsaved" };
      } else if (!store && !failed) {
        current = { enabled, status: "default" };
      }
      return current;
    },
  };
};

export default createWatcherSwitch;
