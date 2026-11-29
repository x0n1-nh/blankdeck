import type { AppFailure } from "./apps";

export const HOME_WATCHER_PATHS = {
  apps: "/apps",
  home: "/home",
  leave: "/leave",
  startup: "/startup",
  status: "/",
  switch: "/control/watcher",
  watch: "/watch",
} as const;

export type HomeWatcherReply = Readonly<Record<string, unknown>>;
export type HomeWatcherMessage = "handoff.homeTryAgain" | "handoff.wouldOpenHome";

export interface HomeWatcherPlatform {
  readonly available: boolean;
  flushDiagnostics(): void;
  isHidden(): boolean;
  loadServiceModule(ready: () => void, failed: () => void): () => void;
  notify(message: HomeWatcherMessage): void;
  openSamsungHome(failed: () => void): void;
  platformVersion(): number;
  // The key the service wrote to the launcher's private folder; null if it cannot be read.
  privateKey(): string | null;
  record(event: string, data: Readonly<Record<string, unknown>>): void;
  // A request with a body is sent as POST.
  request(
    path: string,
    timeoutMs: number,
    done: (value: HomeWatcherReply) => void,
    failed: () => void,
    body?: string,
  ): () => void;
  startAppControl(accepted: () => void, failed: () => void): void;
  startWrtService(accepted: () => void, failed: () => void): void;
  subscribeVisibility(listener: () => void): () => void;
}

// Q65B fork: the owner's off switch as the background service reports it.
export interface WatcherSwitch {
  readonly enabled: boolean;
  readonly status: "default" | "saved" | "unsaved" | "unreadable";
}

export interface HomeWatcherService {
  dispose(): void;
  isLeaving(): boolean;
  // `failed`: the service does not answer, or is too old to have the switch.
  readSwitch(done: (value: WatcherSwitch) => void, failed: () => void): void;
  reportApps(ids: readonly string[]): void;
  reportStartup(trace: unknown): void;
  request(path: string, done?: (status: HomeWatcherReply) => void, failed?: AppFailure): void;
  setSwitch(enabled: boolean, done: (value: WatcherSwitch) => void, failed: () => void): void;
  start(done?: () => void, failed?: AppFailure): void;
  useSamsungHome(): void;
  watch(id: string, done?: () => void, failed?: AppFailure): void;
}
