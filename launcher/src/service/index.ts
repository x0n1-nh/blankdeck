import type { ClientRequest, IncomingMessage, Server, ServerResponse } from "http";

import type { DiagnosticHealth, DiagnosticRecord, DiagnosticStorage } from "../contracts/diagnostics";
import type contextFactory from "../diagnostics/context";
import type { DiagnosticsStorageHost } from "../diagnostics/service/openDiagnosticsStore";
import type storageFactory from "../diagnostics/storage";

import type artFactory from "./createArtMode";
import type { ArtModeStatus } from "./createArtMode";
import type modeFactory from "./createHomeMode";
import type ipControlFactory from "./createIpControl";
import type { IpControlServiceHost } from "./createIpControl";
import type wallpaperFactory from "./createWallpaperService";
import type switchFactory from "./createWatcherSwitch";
import type storeFactory from "./openHomeStore";
import {
  LAUNCHER_APP_ID,
  LOOPBACK_HOST,
  OTHER_LAUNCHER_APP_IDS,
  SAMSUNG_API_PORT,
  SAMSUNG_APPLICATIONS_PATH,
  SAMSUNG_INFO_PATH,
  WATCHER_PORT,
} from "./protocol";

type ServiceTimer = ReturnType<typeof setTimeout>;
type ApiReply = Readonly<Record<string, unknown>>;
type TvCapability = "unknown" | "frame" | "non-frame" | "not-advertised";

interface AppStatus {
  readonly running: boolean;
  readonly visible: boolean;
}

interface AppSnapshot {
  complete: boolean;
  // Q65B fork: apps whose status could not be read; they keep their previous value.
  failed: string[];
  running: Record<string, boolean>;
  timedOut?: boolean;
  visible: string | null;
}

interface LaunchCandidate {
  readonly epoch: number;
  readonly reason: string;
  timer: ServiceTimer | undefined;
  readonly watched: string | null;
}

interface WatcherState {
  apps: string[];
  // Q65B fork: false while waiting; nothing is reclaimed until the launcher is seen or the page asks.
  armed?: boolean;
  // Q65B fork: since when the watched app has stayed on screen, and the last poll (slower polling).
  calmSince?: number;
  epoch: number;
  guard: {
    capability: TvCapability;
    artMode: ArtModeStatus | "not-supported";
    pending: { reason: string; at: number } | null;
    lastBlocked: string | null;
    launchCalls: number;
    history: { at: number; kind: string; detail: string }[];
  };
  heartbeats: number;
  hiddenSince: number;
  last: string | null;
  lastLaunch: number;
  leaving: boolean;
  polledAt?: number;
  running: Record<string, boolean>;
  seen: boolean;
  selfVisible: boolean | null;
  snapAt?: number;
  startup?: ApiReply;
  // Q65B fork: relaunches not yet followed by the launcher becoming visible (loop brake).
  unconfirmed?: number;
  unseenScanAt?: number;
  // Since when a running app's status has been unreadable while the launcher is covered.
  unsureSince?: number;
  watchAt: number;
  watched: string | null;
  watchedHiddenSince: number;
  watchedRan?: boolean;
  watchedStoppedSince?: number;
}

interface ServiceDiagnostics {
  attach(storage: DiagnosticStorage): void;
  flushStorage(): void;
  ingest(events: unknown): boolean;
  record(name: string, data?: unknown): void;
  snapshot(): { schema_version: 1; records: DiagnosticRecord[]; health?: DiagnosticHealth };
}

interface ServiceDiagnosticContext {
  accept(value: unknown): void;
  enrich(snapshot: object, control: ReturnType<ReturnType<typeof modeFactory>["read"]>, state: WatcherState): object;
  start(): void;
}

declare const tizen: DiagnosticsStorageHost &
  IpControlServiceHost & {
    readonly application: {
      launch(id: string, ready: () => void, failed: (error?: { message?: string } | null) => void): void;
      getAppInfo?(id: string): unknown;
    };
  };
declare const require: {
  (name: "http"): typeof import("http");
  (name: "url"): typeof import("url");
  (name: "./artmode"): typeof artFactory;
  (name: "./home-mode"): typeof modeFactory;
  (name: "./home-store"): typeof storeFactory;
  (name: "./watcher-switch"): typeof switchFactory;
  (name: "os"): { uptime(): number };
  (name: "./ip-control"): typeof ipControlFactory;
  (name: "./diagnostics"): { createDiagnostics(source: "service"): ServiceDiagnostics };
  (name: "./diagnostics-context"): typeof contextFactory;
  (name: "./diagnostics-store"): typeof storageFactory;
  (name: "./wallpaper"): typeof wallpaperFactory;
};

const object = (value: unknown): ApiReply | null =>
  value !== null && typeof value === "object" ? (value as ApiReply) : null;
const errorMessage = (value: unknown) => {
  const message = object(value)?.message;
  return typeof message === "string" ? message : undefined;
};
const eventBatch = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value;
  }
  const packet = object(value);
  return packet?.schema_version === DIAGNOSTIC_SCHEMA_VERSION ? packet.records : null;
};

const isAppStatus = (value: ApiReply | null): value is ApiReply & AppStatus =>
  value !== null && typeof value.running === "boolean" && typeof value.visible === "boolean";

const tvCapability = (info: ApiReply | null): TvCapability => {
  const device = object(info?.device);
  const flag = device?.FrameTVSupport;
  if (flag === true || flag === "true") {
    return "frame";
  }
  if (flag === false || flag === "false") {
    return "non-frame";
  }
  const validDevice =
    device &&
    !Array.isArray(device) &&
    ((typeof device.modelName === "string" && device.modelName.length > 0) ||
      (typeof device.model === "string" && device.model.length > 0) ||
      device.PowerState === "on" ||
      device.PowerState === "standby" ||
      device.PowerState === "off");
  return validDevice && !Object.prototype.hasOwnProperty.call(device, "FrameTVSupport") ? "not-advertised" : "unknown";
};

// Background watcher that makes the launcher behave like the TV's home screen.
// Hidden web apps are frozen on retail TVs, so this runs as a Tizen web service started at
// boot. It polls the TV's local API (port 8001) and relaunches the launcher when Samsung
// Home covers it, while standing aside for apps opened elsewhere (e.g. a phone cast).
//
// Frame TVs get an extra guard: Art Mode also hides the launcher, so every relaunch there
// needs two fresh "Art Mode off" replies and a recheck of the screen. Other TVs keep the
// fast path (short grace period, direct relaunch). The launcher talks to this service over
// http://127.0.0.1:47790.
const http = require("http");
const createArtMode = require("./artmode");
let diagnostics: ServiceDiagnostics = {
  record: function () {},
  flushStorage: function () {},
  attach: function () {},
  ingest: function () {
    return false;
  },
  snapshot: function () {
    return { schema_version: 1, records: [] };
  },
};
try {
  diagnostics = require("./diagnostics").createDiagnostics("service");
} catch (e) {
  /* optional diagnostics */
}
let diagnosticContext: ServiceDiagnosticContext = {
  start: function () {},
  accept: function () {},
  enrich: function (value: object) {
    return value;
  },
};
try {
  diagnosticContext = require("./diagnostics-context")();
} catch (e) {
  /* optional metadata */
}
const SELF = LAUNCHER_APP_ID;
const HIDDEN_GRACE_MS = 250; // non-Frame: Samsung Home appears almost at once
const FRAME_HIDDEN_GRACE_MS = 1500; // Frame: give Art Mode time to report before reclaiming
const WATCHED_HIDDEN_GRACE_MS = 1500; // non-Frame: an app can briefly report invisible during transitions
const APP_GRACE_MS = 2500;
const WATCH_STOP_GRACE_MS = 1500; // a watched app must stay stopped this long before it's dropped
const WATCH_COVER_GRACE_MS = 10000; // an app the launcher opened may take this long to cover it
const INVENTORY_SCAN_INTERVAL_MS = 5000; // same pace as the visible snapshot: other apps while one is unseen
const BOOT_DELAY_MS = 3000;
const BOOT_FALLBACK_MS = 15000; // launch anyway if the TV type is still unknown
const API_REQUEST_TIMEOUT_MS = 1500;
const MAX_API_REPLY_CHARACTERS = 65536;
const LAUNCH_COOLDOWN_MS = 2000;
// Q65B fork: stop retrying after this many relaunches that never made the launcher visible
// (e.g. the screen is switching off); the count resets as soon as the launcher is seen again.
const MAX_UNCONFIRMED_RELAUNCHES = 3;
const ART_FRESH_TIMEOUT_MS = 2500; // longest a fresh Art Mode read waits for its reply (see createArtMode)
const SCAN_WATCHDOG_MS = 2000;
// Q65B fork: 8 (was 4). On the Q65B the inventory scan after Home took ~2.4 s while Samsung Home loads;
// it is still bounded so a slow local API is not asked for the whole inventory at once.
const MAX_PARALLEL_STATUS_REQUESTS = 8;
const SLOW_SCAN_MS = 4000; // longer inventory scans are logged so slow TVs show up in reports
const CAPABILITY_RETRY_MS = 5000;
const WATCHER_POLL_INTERVAL_MS = 300;
// Q65B fork: while a watched app has stayed on screen this long, the TV is asked less often.
const CALM_AFTER_MS = 10000;
const CALM_POLL_INTERVAL_MS = 1000;
// Q65B fork: loop brake. After this many confirmed relaunches without a watched app inside the window, the next one
// is not made and the Watcher waits until the launcher is seen or the page asks for something.
const MAX_RECLAIMS_PER_WINDOW = 3;
const RECLAIM_WINDOW_MS = 60000;
const RECLAIM_CONFIRM_MS = 30000;
const RECLAIM_REASONS = ["covered without an app", "boot", "boot (TV type unknown)"];
// Q65B fork: a boot launch is made only this soon after the TV started.
const MAX_BOOT_UPTIME_SECONDS = 120;
// A boot launch that could not be made yet is tried again, but only shortly after the service started: the longer it
// waits, the likelier the owner has switched to something the Watcher cannot see (HDMI, live TV).
const BOOT_RETRY_MS = 5000;
const PORT_RETRY_MS = 30000;
const BOOT_RETRY_WINDOW_MS = 30000;
// A running app that cannot be read holds a reclaim at most this long.
const UNSURE_LIMIT_MS = 10000;
const WATCHER_SWITCH_FILENAME = "aerotizen-watcher-switch-v1.json";
const WATCHER_SWITCH_PATH = "/control/watcher";
const MAX_SWITCH_REQUEST_CHARACTERS = 64;
const GUARD_HISTORY_LIMIT = 100;
const MAX_MODE_REQUEST_CHARACTERS = 4096;
const MAX_EVENT_BATCH_CHARACTERS = 16384;
const MAX_EVENT_BATCH_RECORDS = 24;
const DIAGNOSTIC_SCHEMA_VERSION = 1;
const MAX_STARTUP_TRACE_CHARACTERS = 4096;
const MAX_STARTUP_MARKS = 32;
const HOME_CONTROL_PATH = "/control/home";
const DIAGNOSTIC_PATHS = { logs: "/diagnostics/logs", events: "/diagnostics/events" } as const;
const LOCAL_CONTROL_MARKER = "1";
const HTTP_STATUS = {
  ok: 200,
  badRequest: 400,
  forbidden: 403,
  notFound: 404,
  methodNotAllowed: 405,
  conflict: 409,
  tooLarge: 413,
  unsupportedMedia: 415,
} as const;

let started = false;
let stopped = false;
// Another process holds the Watcher port: nothing is watched or launched until it can be taken.
let portBusy = false;
let portRetry: ServiceTimer | undefined;
let server: Server | null = null;
let wallpaper: ReturnType<typeof wallpaperFactory> | null = null;
let interval: ServiceTimer | undefined;
let capabilityRetry: ServiceTimer | undefined;
let busy = false;
// Q65B fork: a power-state read before a non-Frame relaunch is in flight.
let powerCheck = false;
let scanNumber = 0;
let abortScan: (() => void) | null = null;
let cancelGuardScan: (() => void) | null = null;
let pending: LaunchCandidate | null = null;
let bootUntil = 0;
let bootDone = false;
let bootFallback: ServiceTimer | undefined;
let bootTimer: ServiceTimer | undefined;
const state: WatcherState = {
  watched: null,
  seen: false,
  leaving: false,
  apps: [],
  running: {},
  selfVisible: null,
  hiddenSince: 0,
  watchedHiddenSince: 0,
  watchAt: 0,
  lastLaunch: 0,
  last: null,
  epoch: 0,
  heartbeats: 0,
  guard: {
    capability: "unknown",
    artMode: "unknown",
    pending: null,
    lastBlocked: null,
    launchCalls: 0,
    history: [],
  },
};
const createHomeMode = require("./home-mode");
let homeMode = createHomeMode(null, updateMode, true);
// Q65B fork: the owner's off switch; null until both private stores are open.
let watcherSwitch: ReturnType<typeof switchFactory> | null = null;
// A /home, /watch or /leave or a switch change arrived since start: the owner is already using the TV.
let pageCommand = false;
// The page's last /home or /watch while the saved choices were still being opened.
let early: { readonly watched: string | null } | null = null;
let awaiting: { readonly at: number; readonly why: string } | null = null;
let reclaims: number[] = [];
const apiStats = { requests: 0, failures: 0, timeouts: 0, last_ms: 0, max_ms: 0, relaunch_last_ms: 0 };
function watcherEnabled() {
  return !stopped && !portBusy && !!watcherSwitch?.read().enabled && homeMode.read().mode === "watcher";
}
function switchState() {
  return watcherSwitch ? watcherSwitch.read() : null;
}

function record(kind: string, detail: string) {
  diagnostics.record("watcher." + kind, { reason: detail });
  state.guard.history.push({ at: Date.now(), kind: kind, detail: detail });
  if (state.guard.history.length > GUARD_HISTORY_LIMIT) {
    state.guard.history.shift();
  }
}
function block(reason: string) {
  if (state.guard.lastBlocked !== reason) {
    record("blocked", reason);
  }
  state.guard.lastBlocked = reason;
}
function invalidate(reason: string) {
  state.epoch += 1;
  // A stale scan stops asking the TV at once and gives `busy` back.
  abortScan?.();
  cancelGuardScan?.();
  cancelGuardScan = null;
  if (pending) {
    clearTimeout(pending.timer);
    record("cancelled", reason);
  }
  pending = null;
  state.guard.pending = null;
}
// Call whenever state.watched changes: what we learned about the previous app doesn't carry over.
function resetWatchedTiming() {
  state.watchedHiddenSince = 0;
  state.watchedRan = false;
  state.watchedStoppedSince = 0;
  state.calmSince = 0;
}
function resetHiddenTiming() {
  state.hiddenSince = 0;
  state.watchedHiddenSince = 0;
  state.watchedStoppedSince = 0;
  state.selfVisible = null;
  state.unsureSince = 0;
  state.watchAt = Date.now();
}
function resetTracking() {
  state.watched = null;
  state.seen = false;
  resetWatchedTiming();
  resetHiddenTiming();
}

const art = createArtMode({
  onChange: function (value, reason) {
    const previous = state.guard.artMode;
    state.guard.artMode = value;
    if (value !== "off" || previous !== "off") {
      invalidate("Art status: " + value);
      if (value !== previous) {
        resetHiddenTiming();
        record("art-status", value);
      }
    }
    if (value !== "off") {
      block("Art status: " + value + " (" + reason + ")");
    }
  },
});

function get(path: string, cb: (value: ApiReply | null, unavailable: boolean) => void): () => void {
  let settled = false;
  let req: ClientRequest | null = null;
  const sentAt = Date.now();
  apiStats.requests += 1;
  const timer = setTimeout(function () {
    apiStats.timeouts += 1;
    finish(null, false);
    if (req) {
      req?.destroy();
    }
  }, API_REQUEST_TIMEOUT_MS);
  function finish(value: ApiReply | null, unavailable: boolean) {
    if (settled) {
      return;
    }
    settled = true;
    clearTimeout(timer);
    apiStats.last_ms = Date.now() - sentAt;
    apiStats.max_ms = Math.max(apiStats.max_ms, apiStats.last_ms);
    if (!value && !unavailable) {
      apiStats.failures += 1;
    }
    cb(value, unavailable);
  }
  try {
    req = http.get({ host: LOOPBACK_HOST, port: SAMSUNG_API_PORT, path: path }, function (res) {
      let body = "";
      res.on("data", function (chunk: string | Buffer) {
        body += chunk.toString();
        if (body.length > MAX_API_REPLY_CHARACTERS) {
          finish(null, false);
          req?.destroy();
        }
      });
      res.on("error", function () {
        finish(null, false);
      });
      res.on("end", function () {
        if (res.statusCode === HTTP_STATUS.notFound) {
          finish(null, true);
          return;
        }
        if (res.statusCode !== HTTP_STATUS.ok) {
          finish(null, false);
          return;
        }
        let value: ApiReply | null = null;
        try {
          value = object(JSON.parse(body));
        } catch (e) {
          /* Invalid data blocks a relaunch. */
        }
        finish(value, false);
      });
    });
    req.on("error", function () {
      finish(null, false);
    });
  } catch (e) {
    finish(null, false);
  }
  // Drops the request without calling back.
  return function () {
    if (settled) {
      return;
    }
    settled = true;
    clearTimeout(timer);
    req?.destroy();
  };
}
function appStatus(id: string, cb: (value: AppStatus | null, unavailable: boolean) => void): () => void {
  return get(SAMSUNG_APPLICATIONS_PATH + encodeURIComponent(id), function (value, unavailable) {
    cb(isAppStatus(value) ? value : null, unavailable);
  });
}
// Requests go out MAX_PARALLEL_STATUS_REQUESTS at a time, each with its own timeout, so a scan
// gets one request timeout per batch. Direct status checks keep the shorter SCAN_WATCHDOG_MS.
function inventoryDeadline(count: number) {
  return Math.max(1, Math.ceil(count / MAX_PARALLEL_STATUS_REQUESTS)) * API_REQUEST_TIMEOUT_MS;
}
// A Frame relaunch runs two fresh Art reads around the recheck: the launcher status, the watched
// app's status when there is one, the batched inventory (when any apps are registered) and the
// power check. Each step keeps its own timeout, so the guard is the sum of them rather than a
// fixed number that a long inventory would outrun.
function guardDeadline(watched: string | null) {
  const inventory = state.apps.length ? inventoryDeadline(state.apps.length) : 0;
  return 2 * ART_FRESH_TIMEOUT_MS + (watched ? 3 : 2) * API_REQUEST_TIMEOUT_MS + inventory;
}
// Returns a function that cancels the scan: no more requests start, open ones are destroyed and
// `cb` is not called. A scan that reaches its deadline is cancelled the same way, then reported
// as incomplete.
function snapshot(cb: (value: AppSnapshot) => void): () => void {
  const ids = state.apps.slice();
  const result: AppSnapshot = { running: {}, visible: null, complete: true, failed: [] };
  function unknownStatus(id: string) {
    result.failed.push(id);
    result.running[id] = !!state.running[id];
  }
  function report() {
    cb({
      running: Object.assign({}, result.running),
      visible: result.visible,
      complete: result.complete,
      failed: result.failed.slice(),
      timedOut: result.timedOut,
    });
  }
  if (!ids.length) {
    report();
    return function () {};
  }
  const startedAt = Date.now();
  const aborts: (() => void)[] = [];
  let left = ids.length;
  let active = 0;
  let index = 0;
  let over = false;
  function stop() {
    over = true;
    clearTimeout(deadline);
    // Answered requests are already settled, so only the open ones are destroyed.
    aborts.forEach(function (abort) {
      abort();
    });
  }
  function settle() {
    while (!over && active < MAX_PARALLEL_STATUS_REQUESTS && index < ids.length) {
      const id = ids[index];
      index += 1;
      request(id);
    }
    if (!over && !left) {
      stop();
      report();
    }
  }
  function request(id: string) {
    active += 1;
    const abort = appStatus(id, function (value, unavailable) {
      active -= 1;
      left -= 1;
      if (!value && !unavailable) {
        result.complete = false;
        unknownStatus(id);
      } else {
        result.running[id] = !!(value && value.running);
      }
      if (value && value.visible) {
        result.visible = id;
      }
      settle();
    });
    aborts.push(abort);
  }
  const deadline = setTimeout(function () {
    if (over) {
      return;
    }
    result.complete = false;
    result.timedOut = true;
    ids
      .filter(function (id) {
        return !Object.prototype.hasOwnProperty.call(result.running, id);
      })
      .forEach(unknownStatus);
    record(
      "scan-timeout",
      "app inventory timed out after " +
        (Date.now() - startedAt) +
        " ms, " +
        (ids.length - left) +
        " of " +
        ids.length +
        " answered",
    );
    stop();
    report();
  }, inventoryDeadline(ids.length));
  settle();
  return stop;
}
function standAside(result: AppSnapshot, knownApp?: string | null) {
  let id = result.visible;
  if (!id) {
    for (const key in result.running) {
      if (key !== knownApp && result.running[key] && !state.running[key]) {
        id = key;
        break;
      }
    }
  }
  state.running = result.running;
  if (!id) {
    return false;
  }
  invalidate("another app is active");
  state.watched = id;
  state.seen = result.visible === id;
  resetWatchedTiming();
  state.last = "stand aside: " + id;
  return true;
}
function isFrame() {
  return state.guard.capability === "frame";
}
function hiddenGrace() {
  return isFrame() ? FRAME_HIDDEN_GRACE_MS : HIDDEN_GRACE_MS;
}
function launchNow(why: string) {
  if (!watcherEnabled() || state.leaving) {
    return;
  }
  if ((state.unconfirmed || 0) >= MAX_UNCONFIRMED_RELAUNCHES) {
    block("relaunch not confirmed " + MAX_UNCONFIRMED_RELAUNCHES + " times; waiting until the launcher is seen");
    return;
  }
  if (Date.now() - state.lastLaunch < LAUNCH_COOLDOWN_MS || braked(why)) {
    return;
  }
  commitLaunch(why);
}
function braked(why: string) {
  if (RECLAIM_REASONS.indexOf(why) < 0) {
    return false;
  }
  const since = Date.now() - RECLAIM_WINDOW_MS;
  reclaims = reclaims.filter(function (at) {
    return at > since;
  });
  if (reclaims.length < MAX_RECLAIMS_PER_WINDOW) {
    return false;
  }
  state.armed = false;
  block("relaunched too often; waiting until the launcher is opened");
  return true;
}
// The launcher is on screen: if a relaunch was waiting for this, it worked.
function confirmLaunch() {
  if (!awaiting) {
    return;
  }
  const duration = Date.now() - awaiting.at;
  if (duration <= RECLAIM_CONFIRM_MS) {
    apiStats.relaunch_last_ms = duration;
    diagnostics.record("watcher.confirmed", { reason: awaiting.why, duration_ms: duration });
    if (RECLAIM_REASONS.indexOf(awaiting.why) >= 0) {
      reclaims.push(Date.now());
    }
  }
  awaiting = null;
}
function commitLaunch(why: string) {
  state.lastLaunch = Date.now();
  state.watched = null;
  state.seen = false;
  state.guard.lastBlocked = null;
  state.guard.launchCalls += 1;
  state.unconfirmed = (state.unconfirmed || 0) + 1;
  // A boot launch that was permitted may be retried by the normal poll.
  state.armed = true;
  // A retry keeps the first request's time.
  if (!awaiting || awaiting.why !== why) {
    awaiting = { at: Date.now(), why: why };
  }
  record("launch", why);
  try {
    tizen.application.launch(
      SELF,
      function () {
        state.last = "relaunched: " + why;
      },
      function (e?: { message?: string } | null) {
        state.last = "relaunch failed: " + (e && e.message);
      },
    );
  } catch (e) {
    state.last = "relaunch threw: " + errorMessage(e);
  }
}
// Open the launcher once at boot on non-Frame TVs. Frame TVs leave this to the guarded
// watcher, so a Frame booting into Art Mode stays there. If the type never resolves, launch
// anyway: a TV that boots to Samsung Home is worse than a rare Art interruption.
function bootLaunch() {
  if (bootDone || !watcherEnabled() || state.leaving) {
    return;
  }
  bootDone = true;
  clearTimeout(bootFallback);
  bootTimer = setTimeout(attemptBoot, Math.max(0, bootUntil - Date.now()));
}
function attemptBoot() {
  // `armed`: a boot launch was made, or the launcher has been seen.
  if (!watcherEnabled() || state.leaving || state.armed || isFrame()) {
    return;
  }
  ifColdBoot(function () {
    if (state.guard.capability === "unknown") {
      launchNow("boot (TV type unknown)");
    } else {
      launchSelf("boot");
    }
  });
}
function uptimeSeconds(): number | null {
  try {
    const value = require("os").uptime();
    return typeof value === "number" && value >= 0 ? value : null;
  } catch (e) {
    return null;
  }
}
// Calls `launch` only when the service started with the TV and nothing else has happened: otherwise a late boot
// launch would cover what the owner is already using.
function ifColdBoot(launch: () => void) {
  if (pageCommand) {
    block("boot launch skipped: the launcher already sent a request");
    return;
  }
  const uptime = uptimeSeconds();
  if (uptime === null || uptime > MAX_BOOT_UPTIME_SECONDS) {
    block("boot launch skipped: not just after TV start");
    return;
  }
  // Anything temporary (an unreadable reply, a TV not yet on, a change in between) is tried again.
  clearTimeout(bootTimer);
  const startedAt = bootUntil - BOOT_DELAY_MS;
  if (Date.now() + BOOT_RETRY_MS - startedAt <= BOOT_RETRY_WINDOW_MS) {
    bootTimer = setTimeout(attemptBoot, BOOT_RETRY_MS);
  }
  const epoch = state.epoch;
  appStatus(SELF, function (me) {
    if (epoch !== state.epoch || pageCommand || !watcherEnabled() || state.leaving) {
      return;
    }
    if (!me) {
      block("boot launch waiting: launcher status unavailable");
      return;
    }
    if (me.running || me.visible) {
      clearTimeout(bootTimer);
      block("boot launch skipped: launcher already running");
      return;
    }
    launch();
  });
}
function permitted() {
  if (!watcherEnabled()) {
    block("Native Home or handoff mode");
    return false;
  }
  if (state.guard.capability === "non-frame" || state.guard.capability === "not-advertised") {
    return true;
  }
  if (state.guard.capability !== "frame") {
    block("TV capability unknown");
    return false;
  }
  if (state.guard.artMode !== "off") {
    block("Art status: " + state.guard.artMode);
    return false;
  }
  return true;
}
function freshOff(cb: (value: ArtModeStatus) => void) {
  if (state.guard.capability === "non-frame" || state.guard.capability === "not-advertised") {
    cb("off");
    return;
  }
  if (state.guard.capability !== "frame") {
    cb("unknown");
    return;
  }
  art.fresh(cb);
}
function current(candidate: LaunchCandidate) {
  return (
    watcherEnabled() &&
    !state.leaving &&
    pending === candidate &&
    candidate.epoch === state.epoch &&
    candidate.watched === state.watched
  );
}
function cancel(candidate: LaunchCandidate, reason: string) {
  if (pending !== candidate) {
    return;
  }
  block(reason);
  invalidate(reason);
}
function recheck(candidate: LaunchCandidate, cb: () => void) {
  function ready() {
    if (state.guard.capability !== "frame") {
      cb();
      return;
    }
    get(SAMSUNG_INFO_PATH, function (info) {
      if (!current(candidate)) {
        return;
      }
      if (!info || object(info.device)?.PowerState !== "on") {
        cancel(candidate, "TV power state unavailable or not on");
        return;
      }
      cb();
    });
  }
  appStatus(SELF, function (me) {
    if (!current(candidate)) {
      return;
    }
    if (!me || me.visible) {
      cancel(candidate, "launcher visible or status unavailable");
      return;
    }
    if (candidate.watched) {
      appStatus(candidate.watched, function (watched) {
        if (!current(candidate)) {
          return;
        }
        if (!watched || watched.visible || !state.seen) {
          cancel(candidate, "watched app visible or status unavailable");
          return;
        }
        // Also check other apps: a cast can start while a watched app closes.
        cancelGuardScan = snapshot(function (result) {
          if (!current(candidate)) {
            return;
          }
          if (!result.complete) {
            cancel(candidate, "app inventory unavailable");
            return;
          }
          if (standAside(result, candidate.watched)) {
            return;
          }
          ready();
        });
      });
    } else {
      cancelGuardScan = snapshot(function (result) {
        if (!current(candidate)) {
          return;
        }
        if (!result.complete) {
          cancel(candidate, "app inventory unavailable");
          return;
        }
        if (standAside(result)) {
          return;
        }
        ready();
      });
    }
  });
}
function launchSelf(why: string) {
  if (pending || state.leaving || stopped || !permitted()) {
    return;
  }
  if (!isFrame()) {
    // Q65B fork: never relaunch while the TV is going to standby (the screen counts as "covered").
    const epoch = state.epoch;
    powerCheck = true;
    get(SAMSUNG_INFO_PATH, function (info) {
      powerCheck = false;
      if (epoch !== state.epoch || state.leaving || stopped) {
        return;
      }
      if (!info) {
        block("TV power state unavailable");
        return;
      }
      const power = object(info.device)?.PowerState;
      if (typeof power === "string" && power !== "on") {
        block("TV power state: " + power);
        return;
      }
      launchNow(why);
    });
    return;
  }
  if (Date.now() - state.lastLaunch < LAUNCH_COOLDOWN_MS) {
    return;
  }
  const candidate: LaunchCandidate = { epoch: state.epoch, watched: state.watched, reason: why, timer: undefined };
  pending = candidate;
  state.guard.pending = { reason: why, at: Date.now() };
  record("checking", why);
  candidate.timer = setTimeout(function () {
    cancel(candidate, "guard deadline");
  }, guardDeadline(candidate.watched));
  // First read protects the app checks; a second read authorizes the launch itself.
  freshOff(function (value) {
    if (!current(candidate)) {
      return;
    }
    if (value !== "off") {
      cancel(candidate, "fresh Art status: " + value);
      return;
    }
    recheck(candidate, function () {
      if (!current(candidate)) {
        return;
      }
      freshOff(function (finalValue) {
        if (!current(candidate)) {
          return;
        }
        if (finalValue !== "off" || !permitted()) {
          cancel(candidate, "final Art check blocked");
          return;
        }
        // Let a veto frame already buffered after this reply cancel the candidate.
        setTimeout(function () {
          if (!current(candidate) || !permitted()) {
            return;
          }
          clearTimeout(candidate.timer);
          pending = null;
          state.guard.pending = null;
          if (!braked(why)) {
            commitLaunch(why);
          }
        }, 0);
      });
    });
  });
}

function tick() {
  state.heartbeats += 1;
  if (!watcherEnabled() || state.leaving || busy || pending || powerCheck || Date.now() < bootUntil || !permitted()) {
    return;
  }
  const calm = !!state.calmSince && Date.now() - state.calmSince >= CALM_AFTER_MS;
  if (calm && Date.now() - (state.polledAt || 0) < CALM_POLL_INTERVAL_MS) {
    return;
  }
  state.polledAt = Date.now();
  busy = true;
  const number = ++scanNumber;
  const epoch = state.epoch;
  let finished = false;
  let cancelScan: (() => void) | null = null;
  // Direct status checks keep this watchdog; an inventory scan swaps it for its own deadline.
  const watchdog = setTimeout(done, SCAN_WATCHDOG_MS);
  function done() {
    if (finished) {
      return;
    }
    finished = true;
    clearTimeout(watchdog);
    // Stop the scan's queue and open requests before `busy` is released, so the next poll's scan
    // never runs beside a stale one.
    cancelScan?.();
    if (abortScan === done) {
      abortScan = null;
    }
    if (number === scanNumber) {
      busy = false;
    }
  }
  abortScan = done;
  function scan(cb: (value: AppSnapshot) => void) {
    clearTimeout(watchdog);
    cancelScan = snapshot(cb);
  }
  function valid() {
    return !finished && watcherEnabled() && !state.leaving && epoch === state.epoch && number === scanNumber;
  }
  appStatus(SELF, function (me) {
    if (!valid() || !me) {
      done();
      return;
    }
    const now = Date.now();
    if (me.visible) {
      state.selfVisible = true;
      state.hiddenSince = 0;
      state.unconfirmed = 0;
      state.calmSince = 0;
      state.unsureSince = 0;
      state.armed = true;
      confirmLaunch();
      // The launcher stays on screen for a moment after opening an app; keep that watch until the
      // app has had time to cover it. A real return to the launcher resets it through /home.
      if (now - state.watchAt >= WATCH_COVER_GRACE_MS) {
        state.watched = null;
        state.seen = false;
        resetWatchedTiming();
      }
      if (now - (state.snapAt || 0) > INVENTORY_SCAN_INTERVAL_MS) {
        state.snapAt = now;
        scan(function (result) {
          if (valid() && (result.complete || !isFrame())) {
            state.running = result.running;
          }
          done();
        });
      } else {
        done();
      }
      return;
    }
    if (state.selfVisible !== false) {
      state.hiddenSince = now;
    }
    state.selfVisible = false;
    // Waiting: nothing is reclaimed until the launcher has been on screen or the page has asked for something.
    if (!state.armed) {
      done();
      return;
    }
    const settling = now - state.hiddenSince < hiddenGrace() || now - state.watchAt < APP_GRACE_MS;
    // Frame waits out the grace period even for a watched app; other TVs check it at once.
    if (settling && isFrame()) {
      done();
      return;
    }
    if (state.watched) {
      const id = state.watched;
      appStatus(id, function (watched) {
        if (!valid() || state.watched !== id || !watched) {
          done();
          return;
        }
        if (watched.visible) {
          state.seen = true;
          state.watchedHiddenSince = 0;
          state.calmSince = state.calmSince || Date.now();
          done();
          return;
        }
        state.calmSince = 0;
        if (state.seen) {
          if (!state.watchedHiddenSince) {
            state.watchedHiddenSince = Date.now();
          }
          const grace = isFrame() ? FRAME_HIDDEN_GRACE_MS : WATCHED_HIDDEN_GRACE_MS;
          if (Date.now() - state.watchedHiddenSince >= grace) {
            launchSelf("home pressed in " + id);
          }
        } else if (watched.running) {
          state.watchedRan = true;
          state.watchedStoppedSince = 0;
          if (Date.now() - (state.unseenScanAt || 0) >= INVENTORY_SCAN_INTERVAL_MS) {
            // Some apps (YouTube, some third-party players) never report themselves visible.
            // Meanwhile, follow any app that does, e.g. one opened from Samsung Home, so Home in
            // it still returns.
            state.unseenScanAt = Date.now();
            scan(function (result) {
              if (valid() && state.watched === id && result.visible && result.visible !== id) {
                record("unseen", id + " never reported visible; following " + result.visible);
                standAside(result, id);
              }
              done();
            });
            return;
          }
        } else if (state.watchedRan) {
          // It ran and has stayed stopped, so it closed and can't be covering the launcher.
          // Without this, an app that never reports itself visible held the watcher forever.
          if (!state.watchedStoppedSince) {
            state.watchedStoppedSince = Date.now();
          }
          if (Date.now() - (state.watchedStoppedSince || 0) >= WATCH_STOP_GRACE_MS) {
            record("unwatched", id + " stopped running");
            state.watched = null;
            state.watchedHiddenSince = 0;
          }
        }
        done();
      });
      return;
    }
    if (settling) {
      done();
      return;
    }
    const scanAt = Date.now();
    scan(function (result) {
      if (!valid()) {
        done();
        return;
      }
      // A failed status reads as "not running" except on Frame TVs, where any gap blocks a
      // relaunch. The TV's API can stall for seconds while Samsung Home loads.
      // An app that was running and cannot be read now may be what is on screen.
      const unsure = result.failed.some(function (id) {
        return !!state.running[id];
      });
      state.unsureSince = unsure ? state.unsureSince || Date.now() : 0;
      const hold = unsure && Date.now() - (state.unsureSince || 0) < UNSURE_LIMIT_MS;
      if ((result.complete || !isFrame()) && !standAside(result)) {
        if (hold) {
          block("running app status unavailable");
        } else {
          launchSelf("covered without an app");
        }
      }
      // Scans that hit their deadline are logged by snapshot() as scan-timeout.
      if (!result.timedOut && Date.now() - scanAt >= SLOW_SCAN_MS) {
        record(
          "slow-scan",
          "app inventory took " + (Date.now() - scanAt) + " ms" + (result.complete ? "" : ", incomplete"),
        );
      }
      done();
    });
  });
}

function discoverCapability() {
  if (!watcherEnabled()) {
    return;
  }
  get(SAMSUNG_INFO_PATH, function (info) {
    if (!watcherEnabled()) {
      return;
    }
    // Missing optional flags on a valid TV keep the non-Frame path.
    const capability = tvCapability(info);
    state.guard.capability = capability;
    record("capability", capability);
    if (capability === "frame") {
      art.start();
      bootLaunch();
    } else if (capability === "non-frame" || capability === "not-advertised") {
      state.guard.artMode = "not-supported";
      bootLaunch();
    } else {
      block("TV capability unknown");
      capabilityRetry = setTimeout(discoverCapability, CAPABILITY_RETRY_MS);
    }
  });
}
function updateMode() {
  diagnostics.record("service.mode", { mode: homeMode.read().mode });
  invalidate("Home routing mode changed");
  resetTracking();
  state.armed = false;
  awaiting = null;
  scanNumber += 1;
  busy = false;
  clearInterval(interval);
  clearTimeout(capabilityRetry);
  clearTimeout(bootFallback);
  clearTimeout(bootTimer);
  if (interval || capabilityRetry || bootFallback || bootTimer) {
    art.stop();
  }
  interval = undefined;
  capabilityRetry = undefined;
  bootFallback = undefined;
  bootTimer = undefined;
  if (!started || !watcherEnabled()) {
    return;
  }
  bootUntil = Date.now() + BOOT_DELAY_MS;
  bootDone = false;
  interval = setInterval(tick, WATCHER_POLL_INTERVAL_MS);
  bootFallback = setTimeout(bootLaunch, BOOT_FALLBACK_MS);
  discoverCapability();
}
function controlHome(req: IncomingMessage, res: ServerResponse) {
  function reply(code: number, value: unknown) {
    res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(value));
  }
  const headers = req.headers || {};
  if (req.method !== "POST") {
    reply(HTTP_STATUS.methodNotAllowed, { error: "POST required" });
    return;
  }
  if (headers.origin || headers["x-aerotizen-home"] !== LOCAL_CONTROL_MARKER) {
    reply(HTTP_STATUS.forbidden, { error: "Local native control required" });
    return;
  }
  if (headers["content-type"] !== "application/json") {
    reply(HTTP_STATUS.unsupportedMedia, { error: "JSON required" });
    return;
  }
  let body = "";
  let finished = false;
  if (req.setEncoding) {
    req.setEncoding("utf8");
  }
  req.on("data", function (chunk: string | Buffer) {
    if (finished) {
      return;
    }
    body += chunk.toString();
    if (body.length > MAX_MODE_REQUEST_CHARACTERS) {
      finished = true;
      reply(HTTP_STATUS.tooLarge, { error: "Request too large" });
    }
  });
  req.on("error", function () {
    if (!finished) {
      finished = true;
      reply(HTTP_STATUS.badRequest, { error: "Request failed" });
    }
  });
  req.on("end", function () {
    if (finished) {
      return;
    }
    finished = true;
    try {
      reply(HTTP_STATUS.ok, homeMode.change(JSON.parse(body)));
    } catch (e) {
      reply(HTTP_STATUS.conflict, { error: errorMessage(e), homeControl: homeMode.read() });
    }
  });
}
// Q65B fork: local numbers only, added to the developer-gated log when it is read.
function watcherMetrics() {
  const metrics: Record<string, number> = {
    watcher_api_requests: apiStats.requests,
    watcher_api_failures: apiStats.failures,
    watcher_api_timeouts: apiStats.timeouts,
    watcher_api_last_ms: apiStats.last_ms,
    watcher_api_max_ms: apiStats.max_ms,
    watcher_relaunch_last_ms: apiStats.relaunch_last_ms,
  };
  if (typeof process !== "undefined") {
    if (process.memoryUsage) {
      const memory = process.memoryUsage();
      metrics.watcher_rss_bytes = memory.rss;
      metrics.watcher_heap_bytes = memory.heapUsed;
    }
    if (process.cpuUsage) {
      const cpu = process.cpuUsage();
      metrics.watcher_cpu_ms = Math.round((cpu.user + cpu.system) / 1000);
    }
    if (process.uptime) {
      metrics.watcher_service_seconds = Math.round(process.uptime());
    }
  }
  return metrics;
}
function enrichedLogs() {
  const logs = diagnosticContext.enrich(diagnostics.snapshot(), homeMode.read(), state) as { context?: object };
  return Object.assign({}, logs, { context: Object.assign({}, logs.context, watcherMetrics()) });
}
function stateResponse() {
  return Object.assign({}, state, {
    art: art.getState(),
    homeControl: homeMode.read(),
    watcherSwitch: switchState(),
    watching: watcherEnabled(),
  });
}
// The launcher page sends no web origin: none at all, "null" or "file://".
function isLocalOrigin(origin: unknown) {
  return !origin || origin === "null" || origin === "file://";
}
// Q65B fork: only the launcher page may change the owner's off switch.
// The Origin check alone would let a sandboxed web frame (Origin "null") through, so a change also needs the private
// key only the launcher can read. Without a key, only "off" is accepted: the way out must keep working.
function controlWatcher(req: IncomingMessage, res: ServerResponse, candidate: unknown) {
  const origin = (req.headers || {}).origin;
  const local = isLocalOrigin(origin);
  let finished = false;
  function reply(code: number, value: unknown) {
    finished = true;
    const headers: Record<string, string> = { "Content-Type": "application/json", "Cache-Control": "no-store" };
    if (local && origin) {
      headers["Access-Control-Allow-Origin"] = String(origin);
    }
    res.writeHead(code, headers);
    res.end(JSON.stringify(value));
  }
  if (req.method !== "POST") {
    reply(HTTP_STATUS.methodNotAllowed, { error: "POST required" });
    return;
  }
  if (!local) {
    reply(HTTP_STATUS.forbidden, { error: "Local launcher required" });
    return;
  }
  let body = "";
  if (req.setEncoding) {
    req.setEncoding("utf8");
  }
  req.on("data", function (chunk: string | Buffer) {
    if (!finished) {
      body += chunk.toString();
      if (body.length > MAX_SWITCH_REQUEST_CHARACTERS) {
        reply(HTTP_STATUS.tooLarge, { error: "Request too large" });
      }
    }
  });
  req.on("error", function () {
    if (!finished) {
      reply(HTTP_STATUS.badRequest, { error: "Request failed" });
    }
  });
  req.on("end", function () {
    if (finished) {
      return;
    }
    if (body !== "on" && body !== "off") {
      reply(HTTP_STATUS.badRequest, { error: "Expected on or off" });
      return;
    }
    const owner = wallpaper ? wallpaper.authorizes(candidate) : null;
    if (owner === false || (owner === null && body === "on")) {
      reply(HTTP_STATUS.forbidden, { error: "Launcher key required" });
      return;
    }
    if (!watcherSwitch) {
      reply(HTTP_STATUS.conflict, { error: "Service still starting" });
      return;
    }
    const before = watcherSwitch.read().enabled;
    // Without a key anyone local could send "off": it then lasts only until the service restarts.
    const after = watcherSwitch.change(body === "on", owner !== null);
    pageCommand = true;
    const applied = after.status !== "unsaved" && after.enabled === (body === "on");
    diagnostics.record("watcher.switch", {
      reason: applied ? "watcher switch " + body : "watcher switch not saved",
    });
    if (after.enabled !== before) {
      reclaims = [];
      updateMode();
    }
    reply(HTTP_STATUS.ok, stateResponse());
  });
}
function diagnosticRequest(req: IncomingMessage, res: ServerResponse, pathname: string) {
  const headers = req.headers || {};
  function reply(code: number, data: unknown) {
    const responseHeaders: Record<string, string | string[]> = {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    };
    if (headers.origin === "null" || headers.origin === "file://") {
      responseHeaders["Access-Control-Allow-Origin"] = headers.origin;
    }
    res.writeHead(code, responseHeaders);
    res.end(JSON.stringify(data));
  }
  if (pathname === DIAGNOSTIC_PATHS.logs) {
    if (req.method !== "GET" || headers.origin || headers["x-aerotizen-diagnostics"] !== LOCAL_CONTROL_MARKER) {
      reply(HTTP_STATUS.forbidden, { error: "Developer connection required" });
      return;
    }
    reply(HTTP_STATUS.ok, enrichedLogs());
    return;
  }
  if (req.method !== "POST" || (headers.origin && headers.origin !== "null" && headers.origin !== "file://")) {
    reply(HTTP_STATUS.forbidden, { error: "Local launcher events required" });
    return;
  }
  let body = "";
  let finished = false;
  if (req.setEncoding) {
    req.setEncoding("utf8");
  }
  req.on("data", function (chunk: string | Buffer) {
    if (finished) {
      return;
    }
    body += chunk.toString();
    if (body.length > MAX_EVENT_BATCH_CHARACTERS) {
      finished = true;
      reply(HTTP_STATUS.tooLarge, { error: "Event batch too large" });
    }
  });
  req.on("error", function () {
    if (!finished) {
      finished = true;
      reply(HTTP_STATUS.badRequest, { error: "Event batch failed" });
    }
  });
  req.on("end", function () {
    if (finished) {
      return;
    }
    finished = true;
    try {
      const packet: unknown = JSON.parse(body);
      const events = eventBatch(packet);
      if (
        !Array.isArray(events) ||
        events.length > MAX_EVENT_BATCH_RECORDS ||
        events.some(function (item) {
          return object(item)?.source !== "ui";
        }) ||
        !diagnostics.ingest(events)
      ) {
        reply(HTTP_STATUS.badRequest, { error: "Invalid event batch" });
        return;
      }
      diagnosticContext.accept(packet);
      reply(HTTP_STATUS.ok, { schema_version: 1, accepted: events.length });
    } catch (e) {
      reply(HTTP_STATUS.badRequest, { error: "Invalid event batch" });
    }
  });
}
// True only when the TV says another launcher package is installed. When the TV cannot be asked, the Watcher
// keeps working (an unanswered question must not switch it off for good) and the diagnostics say so.
function otherLauncherInstalled() {
  const application = typeof tizen !== "undefined" ? tizen.application : undefined;
  if (!application || typeof application.getAppInfo !== "function") {
    diagnostics.record("service.coexistence", { reason: "unknown" });
    return false;
  }
  return OTHER_LAUNCHER_APP_IDS.some(function (id) {
    try {
      return !!application.getAppInfo?.(id);
    } catch (error) {
      if (object(error)?.name !== "NotFoundError") {
        diagnostics.record("service.coexistence", { reason: "unknown" });
      }
      return false;
    }
  });
}
function listenOnWatcherPort() {
  if (!stopped && server) {
    server.listen(WATCHER_PORT, LOOPBACK_HOST);
  }
}
let disposeIpControl: (() => void) | undefined;
export const onStart = () => {
  if (started) {
    return;
  }
  started = true;
  diagnostics.record("service.start");
  try {
    disposeIpControl = require("./ip-control")(typeof tizen !== "undefined" ? tizen : null, (event, data) =>
      diagnostics.record(event, data),
    );
  } catch (error) {
    diagnostics.record("ip_control.start_failed", {
      reason: "ip_control_initialization_failed",
      error: object(error)?.name,
    });
  }
  setTimeout(function () {
    diagnosticContext.start();
  }, 0);
  try {
    require("./diagnostics-store")(typeof tizen !== "undefined" ? tizen : null, function (storage) {
      if (storage) {
        diagnostics.attach(storage);
      }
    });
  } catch (e) {
    /* optional log storage */
  }
  if (otherLauncherInstalled()) {
    // Stand down completely: no port, no polling, no launch. This cannot stop the other launcher.
    stopped = true;
    diagnostics.record("service.coexistence", { reason: "yield" });
    return;
  }
  server = http.createServer(function (req, res) {
    const url = require("url").parse(req.url || "", true);
    const query = url.query;
    const pathname = url.pathname || "";
    if (pathname === DIAGNOSTIC_PATHS.logs || pathname === DIAGNOSTIC_PATHS.events) {
      diagnosticRequest(req, res, pathname);
      return;
    }
    // Q65B fork: personal wallpapers (key-protected; see createWallpaperService).
    if (wallpaper && wallpaper.handle(req, res, pathname, query)) {
      return;
    }
    if (pathname === WATCHER_SWITCH_PATH) {
      controlWatcher(req, res, query.k);
      return;
    }
    if (pathname === HOME_CONTROL_PATH) {
      controlHome(req, res);
      return;
    }
    // Everything below reads or steers the Watcher. A web page gets nothing. A sandboxed frame sends Origin "null"
    // and an image or link sends none, so the launcher's private key is needed too once the service has stored one.
    const origin = (req.headers || {}).origin;
    const local = isLocalOrigin(origin);
    const stateHeaders: Record<string, string> = { "Content-Type": "application/json", "Cache-Control": "no-store" };
    if (local && origin) {
      stateHeaders["Access-Control-Allow-Origin"] = String(origin);
    }
    if (!local || (wallpaper && wallpaper.authorizes(query.k) === false)) {
      res.writeHead(HTTP_STATUS.forbidden, stateHeaders);
      res.end(JSON.stringify({ error: "Local launcher required" }));
      return;
    }
    if (["/home", "/leave", "/watch"].indexOf(pathname) >= 0) {
      diagnostics.record("service.request", { action: pathname.slice(1) });
    }
    if (
      (pathname === "/watch" && query.id !== undefined && typeof query.id !== "string") ||
      (pathname === "/apps" && query.ids !== undefined && typeof query.ids !== "string")
    ) {
      res.writeHead(HTTP_STATUS.badRequest, stateHeaders);
      res.end(JSON.stringify({ error: "Invalid app identifiers" }));
      return;
    }
    if (
      pathname === "/startup" &&
      typeof query.data === "string" &&
      query.data.length <= MAX_STARTUP_TRACE_CHARACTERS
    ) {
      try {
        const trace = object(JSON.parse(query.data));
        if (
          trace &&
          typeof trace.script_at === "number" &&
          Array.isArray(trace.marks) &&
          trace.marks.length <= MAX_STARTUP_MARKS
        ) {
          state.startup = trace;
        }
      } catch (e) {
        /* Ignore malformed diagnostics. */
      }
    }
    // A boot launch that has not happened yet must not cover what the owner is now doing.
    if (pathname === "/home" || pathname === "/watch" || pathname === "/leave") {
      pageCommand = true;
      clearTimeout(bootTimer);
      clearTimeout(bootFallback);
    }
    if (!watcherSwitch && (pathname === "/home" || pathname === "/watch")) {
      early = { watched: pathname === "/watch" && typeof query.id === "string" ? query.id || null : null };
    } else if (pathname === "/leave") {
      early = null;
    }
    if (pathname === "/watch" && watcherEnabled()) {
      invalidate("app launch requested");
      state.watched = typeof query.id === "string" ? query.id || null : null;
      state.seen = false;
      state.leaving = false;
      state.unconfirmed = 0;
      state.armed = true;
      resetWatchedTiming();
      state.watchAt = Date.now();
    } else if (pathname === "/apps") {
      invalidate("app inventory changed");
      state.apps = (typeof query.ids === "string" ? query.ids : "").split(",").filter(Boolean);
      state.snapAt = 0; // re-read what is running before Home can be pressed
    } else if (pathname === "/leave") {
      invalidate("Samsung Home escape");
      state.leaving = true;
      resetTracking();
    } else if (pathname === "/home") {
      invalidate("launcher returned");
      state.unconfirmed = 0;
      state.armed = true;
      state.leaving = false;
      resetTracking();
    }
    const response = stateResponse();
    res.writeHead(HTTP_STATUS.ok, stateHeaders);
    res.end(JSON.stringify(response));
  });
  // Without this listener a busy port would end the service, which would then restart again and again.
  server.on("error", function (error: { code?: string }) {
    if (stopped) {
      return;
    }
    if (error?.code !== "EADDRINUSE" || server?.listening) {
      // A server that is already listening can report other errors. It keeps serving: nothing to retry.
      diagnostics.record("service.coexistence", { reason: "server_error" });
      return;
    }
    if (!portBusy) {
      portBusy = true;
      diagnostics.record("service.coexistence", { reason: "port_busy" });
      updateMode();
    }
    clearTimeout(portRetry);
    portRetry = setTimeout(listenOnWatcherPort, PORT_RETRY_MS);
  });
  server.on("listening", function () {
    // The launcher's key is published only while this service owns the port (see createWallpaperService).
    wallpaper?.activate();
    if (portBusy) {
      portBusy = false;
      updateMode();
    }
  });
  listenOnWatcherPort();
  // Q65B fork: wallpapers are optional; a failure here must never stop the watcher.
  try {
    wallpaper = require("./wallpaper")(typeof tizen !== "undefined" ? tizen : null, function (event, data) {
      diagnostics.record(event, data);
    });
  } catch (error) {
    wallpaper = null;
    record("wallpaper", "unavailable: " + errorMessage(error));
  }
  const openStore = require("./home-store");
  openStore(typeof tizen !== "undefined" ? tizen : null, function (storage, failed) {
    if (stopped) {
      return;
    }
    openStore(
      typeof tizen !== "undefined" ? tizen : null,
      function (switchStorage, switchFailed) {
        if (stopped) {
          return;
        }
        // Polling starts only when both saved choices are known.
        try {
          watcherSwitch = require("./watcher-switch")(switchStorage, switchFailed);
        } catch (error) {
          record("switch", "unavailable: " + errorMessage(error));
        }
        homeMode = createHomeMode(storage, updateMode, failed);
        updateMode();
        if (early && watcherEnabled()) {
          state.armed = true;
          state.watched = early.watched;
        }
        early = null;
      },
      WATCHER_SWITCH_FILENAME,
    );
  });
};
export const onRequest = () => {};
export const onExit = () => {
  disposeIpControl?.();
  wallpaper?.dispose();
  wallpaper = null;
  diagnostics.record("service.exit");
  diagnostics.flushStorage();
  stopped = true;
  invalidate("service exit");
  scanNumber += 1;
  clearInterval(interval);
  clearTimeout(capabilityRetry);
  clearTimeout(bootFallback);
  clearTimeout(bootTimer);
  clearTimeout(portRetry);
  art.stop();
  if (server) {
    server.close();
    server = null;
  }
};
