import type {
  SettingsDefaults,
  SettingsPreferences,
  SettingsService,
  SettingsSnapshot,
} from "../contracts/preferences";
import { createStore } from "../shared/state/createStore";
import { equalRecord } from "../shared/state/equalRecord";

import { DEFAULT_SETTINGS } from "./preferences/defaults";
import { normalizeSettings } from "./preferences/normalizeSettings";

export interface SettingsServiceOptions {
  defaults?: Partial<SettingsDefaults>;
  locale: { timeFormat(): "12" | "24"; tempUnit(): "C" | "F" };
  speedRange: { MIN: number; MAX: number };
  storage: Pick<Storage, "getItem" | "setItem">;
  storageKey: string;
}

export const UNREADABLE_SUFFIX = ".unreadable";

const snapshot = (values: SettingsPreferences, previous?: SettingsSnapshot): SettingsSnapshot => {
  const next = Object.freeze({
    ...values,
    homeInitialized: values.home !== null,
    customGradient:
      previous && equalRecord(previous.customGradient, values.customGradient)
        ? previous.customGradient
        : Object.freeze({ ...values.customGradient }),
    home:
      previous && equalRecord(previous.home, values.home || [])
        ? previous.home
        : Object.freeze([...(values.home || [])]),
    hiddenApps:
      previous && equalRecord(previous.hiddenApps, values.hiddenApps)
        ? previous.hiddenApps
        : Object.freeze([...values.hiddenApps]),
    continueWatchingApps:
      previous && equalRecord(previous.continueWatchingApps, values.continueWatchingApps)
        ? previous.continueWatchingApps
        : Object.freeze([...values.continueWatchingApps]),
    inputNames:
      previous && equalRecord(previous.inputNames, values.inputNames)
        ? previous.inputNames
        : Object.freeze({ ...values.inputNames }),
    hdmiKeepVisible:
      previous && equalRecord(previous.hdmiKeepVisible, values.hdmiKeepVisible)
        ? previous.hdmiKeepVisible
        : Object.freeze({ ...values.hdmiKeepVisible }),
    // Q65B fork: keep web link identity when the saved links are unchanged.
    webLinks:
      previous &&
      previous.webLinks.length === values.webLinks.length &&
      previous.webLinks.every((link, index) => equalRecord(link, values.webLinks[index]))
        ? previous.webLinks
        : Object.freeze(values.webLinks.map((link) => Object.freeze({ ...link }))),
    folders:
      previous &&
      previous.folders.length === values.folders.length &&
      previous.folders.every(
        (folder, index) =>
          folder.id === values.folders[index].id &&
          folder.name === values.folders[index].name &&
          equalRecord(folder.items, values.folders[index].items),
      )
        ? previous.folders
        : Object.freeze(
            values.folders.map((folder) => Object.freeze({ ...folder, items: Object.freeze([...folder.items]) })),
          ),
    customImage:
      previous && equalRecord(previous.customImage || {}, values.customImage || {})
        ? previous.customImage
        : values.customImage && Object.freeze({ ...values.customImage }),
    customIcons:
      previous &&
      Object.keys(previous.customIcons).length === Object.keys(values.customIcons).length &&
      Object.keys(values.customIcons).every(
        (app) => !!previous.customIcons[app] && equalRecord(previous.customIcons[app], values.customIcons[app]),
      )
        ? previous.customIcons
        : Object.freeze({ ...values.customIcons }),
    weatherLocation:
      previous && equalRecord(previous.weatherLocation || {}, values.weatherLocation || {})
        ? previous.weatherLocation
        : values.weatherLocation && Object.freeze({ ...values.weatherLocation }),
  });
  return previous && equalRecord(previous, next) ? previous : next;
};

export const createSettingsService = (options: SettingsServiceOptions): SettingsService => {
  const defaults = { ...DEFAULT_SETTINGS, ...options.defaults };
  const normalize = (value: unknown) => normalizeSettings(value, defaults, options.locale, options.speedRange);
  const store = createStore(snapshot(normalize(defaults)));
  const subscriptions = new Set<() => void>();
  let disposed = false;
  // Q65B fork: set when load could neither read nor copy what is stored; nothing is written over it afterwards.
  let keepStored = false;
  const values = (state: SettingsSnapshot) => {
    const { homeInitialized, ...preferences } = state;
    return { ...preferences, home: homeInitialized ? [...state.home] : null };
  };
  const persist = (state: SettingsSnapshot) => {
    try {
      options.storage.setItem(options.storageKey, JSON.stringify(values(state)));
    } catch {
      // Preferences remain usable for this session if storage is full or blocked.
    }
  };
  const commit = (value: unknown) => {
    if (disposed) {
      return;
    }
    const next = snapshot(normalize(value), store.getSnapshot());
    if (!keepStored) {
      persist(next);
    }
    store.set(next);
  };
  // Q65B fork: saved preferences, or null when writing over what is stored would destroy it.
  const readSaved = (): unknown => {
    try {
      const raw = options.storage.getItem(options.storageKey);
      if (!raw) {
        return {};
      }
      try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed;
        }
      } catch {
        // Kept below.
      }
      // Throws if the copy cannot be stored, so the original stays.
      options.storage.setItem(options.storageKey + UNREADABLE_SUFFIX, raw);
      return {};
    } catch {
      return null;
    }
  };
  return {
    getSnapshot: store.getSnapshot,
    normalize,
    subscribe(listener) {
      if (disposed) {
        return () => undefined;
      }
      const unsubscribe = store.subscribe(listener);
      subscriptions.add(unsubscribe);
      return () => {
        subscriptions.delete(unsubscribe);
        unsubscribe();
      };
    },
    load() {
      if (disposed) {
        return;
      }
      // Missing, malformed or unavailable storage uses defaults.
      const saved = readSaved();
      keepStored = saved === null;
      commit(saved === null ? {} : saved);
    },
    update(patch) {
      commit({ ...values(store.getSnapshot()), ...patch });
    },
    dispose() {
      disposed = true;
      subscriptions.forEach((unsubscribe) => unsubscribe());
      subscriptions.clear();
    },
  };
};
