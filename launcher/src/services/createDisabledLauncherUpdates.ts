// Q65B fork: the launcher never contacts GitHub (or any server) to check for updates.
// It answers the update interface with no requests and no stored state.
import type { LauncherUpdateNotice } from "../contracts/updates";
import { createStore } from "../shared/state/createStore";

export interface LauncherUpdates extends LauncherUpdateNotice {
  check(): Promise<void>;
  dispose(): void;
}

export const createDisabledLauncherUpdates = (installedVersion: string): LauncherUpdates => {
  const store = createStore({
    check: "idle" as const,
    installedVersion,
    latestVersion: null,
    releaseNotes: [] as readonly string[],
    unread: false,
  });
  return {
    getSnapshot: store.getSnapshot,
    subscribe: store.subscribe,
    acknowledge() {},
    check: () => Promise.resolve(),
    checkNow() {},
    dispose() {},
  };
};
