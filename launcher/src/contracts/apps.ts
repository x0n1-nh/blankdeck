import type { Store } from "../shared/state/createStore";

import type { InstalledApp } from "./launcher";

export interface AppRecord {
  readonly iconPath?: string;
  readonly id: string;
  readonly name?: string;
  readonly packageId?: string;
  readonly show?: boolean;
}

export interface AppsSnapshot {
  readonly all: readonly InstalledApp[];
  readonly inventory: readonly AppRecord[];
  readonly ready: boolean;
  readonly realIds: readonly string[];
}

export interface AppsConfig {
  // Q65B fork: dock entries that are not installed apps.
  readonly APP_NAME_OVERRIDES: Readonly<Record<string, string>>;
  readonly BROWSER_APP_ID: string;
  readonly DEFAULT_HOME_APPS: readonly string[];
  readonly EXTRA_APP_IDS: readonly string[];
  readonly FIREPLACE_ID: string;
  readonly FIREPLACE_VIDEO: string;
  readonly HBBTV_APP_ID: string;
  readonly HBBTV_LINK_METADATA: string;
  readonly HIDDEN_APPS: RegExp;
  readonly INPUT_ENTRY_PREFIX: string;
  readonly PS5_ID: string;
  readonly PS5_LABEL: RegExp;
  readonly SPOTIFY_APP_ID: string;
  readonly STORE_APP_IDS: readonly string[];
  readonly STORE_PACKAGE: RegExp;
  readonly TV_STORE_IDS?: Readonly<Record<string, string>>;
  readonly WEB_LINK_PREFIX: string;
}

export type AppFailure = (reason?: unknown, detail?: string, error?: unknown) => void;

export interface AppHandoff {
  prepareAppLaunch?(id: string, ready: () => void, failed: AppFailure): void;
  resume?(): void;
  suspendForExternal?(ready: () => void, failed: AppFailure): void;
  watch(id: string): void;
}

export interface AppsPlatform {
  readonly cacheInventory: boolean;
  dispose(): void;
  launch(app: InstalledApp, refresh: () => void): void;
  openStore(): void;
  openUrl(url: string, failed: () => void): void;
  playFireplace(apps: readonly InstalledApp[]): void;
  readInstalled(done: (records: unknown) => void): () => void;
}

export interface AppsService extends Store<AppsSnapshot> {
  byId(id: string): InstalledApp | null;
  defaultHome(): string[];
  dispose(): void;
  launch(app: InstalledApp): void;
  load(done?: (success: boolean) => void): void;
  openStore(): void;
  openUrl(url: string): void;
  playFireplace(): void;
  restore(): void;
  subscribeDiscovery(listener: () => void): () => void;
}
