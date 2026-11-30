"use strict";
// Watcher integration tests. All clocks, Art replies and HTTP requests are local mocks.
const assert = require("node:assert/strict");
const vm = require("node:vm");
const url = require("node:url");
const { EventEmitter } = require("node:events");
const { loadTypeScript } = require("./helpers/load_typescript.cjs");
const { serviceFactory, serviceSource } = require("./helpers/load_service.cjs");
const { createDiagnostics } = loadTypeScript("launcher/src/diagnostics/createDiagnostics.ts");
const { createDiagnosticsPrivacy } = loadTypeScript("launcher/src/diagnostics/createDiagnosticsPrivacy.ts");
const { createDiagnosticsContext } = loadTypeScript("launcher/src/diagnostics/service/createDiagnosticsContext.ts");
const createHomeMode = serviceFactory("home-mode", "launcher/src/service/createHomeMode.ts");
const createWatcherSwitch = serviceFactory("watcher-switch", "launcher/src/service/createWatcherSwitch.ts");
const source = serviceSource("index", "launcher/src/service/index.ts");
const SELF = "BlankDeck1.Home";
const SWITCH_KEY = "7".repeat(32);
const SWITCH_URL = "/control/watcher?k=" + SWITCH_KEY;

function harness(options = {}) {
  let clock = 1000000;
  let serial = 0;
  const timers = new Map();
  const requests = [];
  const servers = [];
  const launches = [];
  let keyActivations = 0;
  const exitOrder = [];
  const artReplies = [];
  const held = new Set();
  const statuses = new Map([[SELF, { running: !options.cold, visible: false }]]);
  let capability = options.capability === undefined ? true : options.capability;
  let powerState = "on";
  let artOptions;
  let artValue = "unknown";
  const stored = options.stored || new Map();
  const preference = options.noPreference
    ? null
    : {
        exists: (key) => stored.has(key),
        getValue: (key) => stored.get(key),
        setValue(key, value) {
          if (options.failStorage) throw new Error("storage failed");
          stored.set(key, value);
        },
      };
  // The owner's off switch has its own private file; no file at all means a TV without a file system.
  const switchFile = options.switchFile || new Map();
  const switchStorage = options.noSwitchStorage
    ? null
    : {
        exists: (key) => switchFile.has(key),
        getValue(key) {
          if (options.failSwitchRead) throw new Error("read failed");
          return switchFile.get(key);
        },
        setValue(key, value) {
          if (options.failSwitchWrite) throw new Error("write failed");
          switchFile.set(key, value);
        },
      };
  let uptime = options.uptime === undefined ? 30 : options.uptime;
  const art = {
    starts: 0,
    stops: 0,
    start() {
      this.starts += 1;
    },
    stop() {
      this.stops += 1;
      artValue = "unknown";
      artOptions.onChange("unknown", "stopped");
    },
    fresh(callback) {
      artReplies.push({ at: clock, callback });
    },
    getState() {
      return { artMode: artValue };
    },
  };
  function timer(fn, delay, interval) {
    const id = ++serial;
    timers.set(id, { at: clock + delay, fn, interval });
    return id;
  }
  function advance(ms) {
    const end = clock + ms;
    let steps = 0;
    for (;;) {
      let selected;
      for (const [id, entry] of timers) {
        if (entry.at <= end && (!selected || entry.at < selected.entry.at)) selected = { id, entry };
      }
      if (!selected) break;
      assert.ok(++steps < 100000, "timer loop must settle");
      clock = selected.entry.at;
      if (selected.entry.interval) selected.entry.at += selected.entry.interval;
      else timers.delete(selected.id);
      selected.entry.fn();
    }
    clock = end;
  }
  function responseFor(path) {
    if (path === "/api/v2/") {
      if (capability === "http-error") return { status: 503, body: {} };
      if (capability === "malformed") return { status: 200, body: { device: {} } };
      if (capability === "bad-metadata") return { status: 200, body: { device: { PowerState: "invalid" } } };
      if (capability === "legacy") return { status: 200, body: { device: { modelName: "Legacy Samsung TV" } } };
      return {
        status: 200,
        body: {
          device:
            capability === "missing"
              ? { PowerState: powerState }
              : { FrameTVSupport: capability, PowerState: powerState },
        },
      };
    }
    const id = decodeURIComponent(path.slice("/api/v2/applications/".length));
    if (statuses.get(id) === "error") return { status: 500, body: {} };
    return statuses.has(id) ? { status: 200, body: statuses.get(id) } : { status: 404, body: {} };
  }
  function respond(item, response = responseFor(item.options.path)) {
    const res = new EventEmitter();
    res.statusCode = response.status;
    item.callback(res);
    res.emit("data", typeof response.body === "string" ? response.body : JSON.stringify(response.body));
    res.emit("end");
    item.replied = true;
  }
  const http = {
    get(options, callback) {
      const req = new EventEmitter();
      const item = { options, callback, req, replied: false };
      req.destroy = () => {
        item.destroyed = true;
      };
      requests.push(item);
      if (!held.has(options.path)) timer(() => respond(item), 0, 0);
      return req;
    },
    createServer(handler) {
      const server = new EventEmitter();
      server.handler = handler;
      server.listen = (port, host) => {
        server.port = port;
        server.host = host;
      };
      server.close = () => {
        server.closed = true;
        exitOrder.push("close");
      };
      servers.push(server);
      return server;
    },
  };
  const context = {
    module: { exports: {} },
    Symbol: undefined,
    Map: undefined,
    Set: undefined,
    Promise: undefined,
    performance: undefined,
    require(name) {
      if (name === "./protocol") return loadTypeScript("launcher/src/service/protocol.ts");
      if (name === "http") return http;
      if (name === "./diagnostics")
        return {
          createDiagnostics: (kind) => createDiagnostics(kind, { later: (fn, ms) => timer(fn, ms, 0) }),
        };
      if (name === "./diagnostics-context")
        return () =>
          createDiagnosticsContext({
            privacy: createDiagnosticsPrivacy(),
            arch: process.arch,
            read: (done) => done(null, "VERSION_ID=9.0.0\nBUILD_ID=test"),
          });
      if (name === "./diagnostics-store") return (tz, ready) => ready(options.diagnosticsStorage || null);
      if (name === "./ip-control") {
        if (options.ipControlLoadError) throw options.ipControlLoadError;
        return () => {};
      }
      if (name === "./artmode")
        return (config) => {
          artOptions = config;
          return art;
        };
      if (name === "./home-mode") return createHomeMode;
      if (name === "./home-store")
        return (tz, ready, filename) => {
          const open = () =>
            filename
              ? ready(switchStorage, !!options.switchStoreFailed)
              : ready(preference, !!options.storageReadFailed);
          // `slowStores`: the private folder answers only after the page's first requests.
          if (options.slowStores && !filename) timer(open, options.slowStores, 0);
          else open();
        };
      if (name === "./watcher-switch") return createWatcherSwitch;
      // Only the wallpaper service's key check matters here.
      if (name === "./wallpaper")
        return () => ({
          handle: () => false,
          activate() {
            keyActivations += 1;
          },
          dispose() {
            exitOrder.push("revoke");
          },
          authorizes: (candidate) => (options.noKey ? null : candidate === SWITCH_KEY),
        });
      if (name === "os")
        return {
          uptime() {
            if (uptime === null) throw new Error("uptime unavailable");
            return uptime;
          },
        };
      if (name === "url") return url;
      throw new Error("Unexpected require: " + name);
    },
    Date: { now: () => clock },
    setTimeout: (fn, ms) => timer(fn, ms, 0),
    clearTimeout: (id) => timers.delete(id),
    setInterval: (fn, ms) => timer(fn, ms, ms),
    clearInterval: (id) => timers.delete(id),
    tizen: {
      preference,
      application: {
        // Absent unless a test gives it: then it answers like the TV for the other launcher's app ID.
        ...(options.appInfo ? { getAppInfo: options.appInfo } : {}),
        launch(id, success) {
          launches.push({ at: clock, id });
          statuses.set(SELF, { running: true, visible: true });
          if (success) success();
        },
      },
    },
  };
  context.exports = context.module.exports;
  vm.runInNewContext(source, context, { filename: "watcher.js" });
  // Like the launcher page, every request carries the private key.
  const keyed = (path) => path + (path.includes("?") ? "&" : "?") + "k=" + SWITCH_KEY;
  function control(path = "/", headers) {
    let body;
    servers[0].handler(
      { method: "GET", url: keyed(path), headers },
      {
        writeHead() {},
        end(value) {
          body = JSON.parse(value);
        },
      },
    );
    return body;
  }
  function post(body, overrides = {}) {
    const req = new EventEmitter();
    Object.assign(
      req,
      {
        method: "POST",
        url: "/control/home",
        headers: { "content-type": "application/json", "x-aerotizen-home": "1" },
      },
      overrides,
    );
    let code, value;
    servers[0].handler(req, {
      writeHead(status) {
        code = status;
      },
      end(data) {
        value = JSON.parse(data);
      },
    });
    req.emit("data", typeof body === "string" ? body : JSON.stringify(body));
    req.emit("end");
    return { code, value };
  }
  function handoff(mode, token = "a".repeat(32)) {
    const current = control().homeControl;
    return post({
      expected_mode: current.mode,
      expected_transaction: current.transaction,
      expected_baseline_sha256: current.baseline_sha256,
      mode,
      transaction: mode === "watcher" ? null : token,
      baseline_sha256: mode === "watcher" ? null : "b".repeat(64),
    });
  }
  const exported = context.module.exports;
  const api = {
    onExit: () => exported.onExit(),
    onRequest: () => exported.onRequest(),
    onStart() {
      exported.onStart();
      // Normal use: the launcher page, which reclaiming depends on, reports itself. `cold` is a start without it.
      if (!options.cold && servers[0]) control("/home");
    },
  };
  return {
    api,
    setUptime(value) {
      uptime = value;
    },
    art,
    artReplies,
    requests,
    servers,
    launches,
    keyActivations: () => keyActivations,
    exitOrder,
    statuses,
    advance,
    control,
    post,
    handoff,
    stored,
    state: () => control(),
    setArt(value) {
      artValue = value;
      artOptions.onChange(value, "mock reply");
    },
    answerArt(value) {
      assert.ok(artReplies.length, "a fresh Art query must exist");
      const waiter = artReplies.shift();
      artValue = value;
      artOptions.onChange(value, "matching-reply");
      waiter.callback(value);
    },
    hold(id) {
      held.add("/api/v2/applications/" + encodeURIComponent(id));
    },
    release(id) {
      held.delete("/api/v2/applications/" + encodeURIComponent(id));
    },
    pendingRequest(id) {
      const path = "/api/v2/applications/" + encodeURIComponent(id);
      return requests.find((item) => item.options.path === path && !item.replied);
    },
    respond,
    setCapability(value) {
      capability = value;
    },
    setPowerState(value) {
      powerState = value;
    },
    now: () => clock,
  };
}

function ready(options) {
  const h = harness(options);
  h.api.onStart();
  h.advance(0);
  h.setArt("off");
  return h;
}
function candidate(h) {
  h.advance(4500);
  assert.equal(h.artReplies.length, 1, "stable hidden Home requests a fresh Art read");
  assert.equal(h.launches.length, 0);
}
function passFirst(h) {
  h.answerArt("off");
  h.advance(0);
  assert.equal(h.artReplies.length, 1, "app recheck requires another fresh Art read");
}
const tests = [];
function test(name, fn) {
  tests.push([name, fn]);
}

test("Home reclaim requires hidden debounce, two fresh off replies and app rechecks", () => {
  const h = ready();
  h.advance(4499);
  assert.equal(h.artReplies.length, 0);
  h.advance(1);
  assert.equal(h.launches.length, 0);
  passFirst(h);
  h.answerArt("off");
  h.advance(0);
  assert.equal(h.launches.length, 1);
  assert.equal(h.launches[0].id, SELF);
  assert.equal(h.state().guard.launchCalls, 1);
});

test("Art on and unknown prevent startup and normal reclaim", () => {
  for (const value of ["on", "unknown"]) {
    const h = ready();
    h.setArt(value);
    h.advance(12000);
    assert.equal(h.launches.length, 0);
    assert.equal(h.artReplies.length, 0);
    assert.ok(h.state().heartbeats > 30);
  }
});

test("cached off without a matching fresh reply never launches", () => {
  const h = ready();
  candidate(h);
  h.advance(15000);
  assert.equal(h.launches.length, 0);
  assert.ok(h.state().guard.history.some((item) => item.detail === "guard deadline"));
});

test("Art on invalidates either fresh check, including a later stale off callback", () => {
  for (const finalStage of [false, true]) {
    const h = ready();
    candidate(h);
    if (finalStage) passFirst(h);
    h.setArt("on");
    h.answerArt("off");
    h.advance(1000);
    assert.equal(h.launches.length, 0);
    assert.equal(h.state().guard.pending, null);
  }
});

test("leave, watch, home and app inventory changes cancel a pending relaunch", () => {
  for (const path of ["/leave", "/watch?id=AppB", "/home", "/apps?ids=AppB"]) {
    const h = ready();
    candidate(h);
    passFirst(h);
    h.control(path);
    h.answerArt("off");
    assert.equal(h.launches.length, 0, path);
    assert.equal(h.state().guard.pending, null, path);
    if (path === "/leave") {
      h.advance(15000);
      assert.equal(h.launches.length, 0);
      assert.equal(h.state().leaving, true);
    }
  }
});

test("final recheck stands aside when an app becomes visible or newly running", () => {
  for (const visible of [true, false]) {
    const h = ready();
    h.statuses.set("AppB", { running: false, visible: false });
    h.control("/apps?ids=AppB");
    candidate(h);
    h.statuses.set("AppB", { running: true, visible });
    h.answerArt("off");
    h.advance(0);
    assert.equal(h.launches.length, 0);
    assert.equal(h.artReplies.length, 0);
    assert.equal(h.state().watched, "AppB");
  }
});

test("Art change while SELF recheck is outstanding invalidates the late response", () => {
  const h = ready();
  candidate(h);
  h.hold(SELF);
  h.answerArt("off");
  const req = h.pendingRequest(SELF);
  assert.ok(req);
  h.setArt("on");
  h.respond(req);
  h.advance(0);
  assert.equal(h.launches.length, 0);
  assert.equal(h.artReplies.length, 0);
});

test("Art exit restarts the grace period before Home can be reclaimed", () => {
  const h = ready();
  h.setArt("on");
  h.advance(12000);
  h.setArt("off");
  h.advance(2499);
  assert.equal(h.launches.length, 0);
  assert.equal(h.artReplies.length, 0);
  h.advance(201);
  assert.equal(h.artReplies.length, 1);
  passFirst(h);
  h.answerArt("off");
  h.advance(0);
  assert.equal(h.launches.length, 1);
});

test("malformed or unavailable capability blocks instead of assuming Art is unsupported", () => {
  for (const capability of ["malformed", "bad-metadata", "http-error", null, "yes"]) {
    const h = harness({ capability });
    h.api.onStart();
    h.advance(12000);
    assert.equal(h.launches.length, 0);
    assert.equal(h.art.starts, 0);
    assert.equal(h.state().guard.capability, "unknown");
  }
});

test("non-Frame and valid older APIs skip Art checks without starting its client", () => {
  for (const capability of [false, "false", "missing", "legacy"]) {
    const h = harness({ capability });
    h.api.onStart();
    h.advance(5000);
    assert.equal(h.launches.length, 1);
    assert.equal(h.art.starts, 0);
    assert.equal(h.artReplies.length, 0);
    assert.equal(
      h.state().guard.capability,
      capability === false || capability === "false" ? "non-frame" : "not-advertised",
    );
  }
});

test("both supported Frame flag formats require the Art client and block until a fresh status", () => {
  for (const capability of [true, "true"]) {
    const h = harness({ capability });
    h.api.onStart();
    h.advance(12000);
    assert.equal(h.state().guard.capability, "frame");
    assert.equal(h.art.starts, 1);
    assert.equal(h.launches.length, 0);
  }
});

test("failed app checks and late responses cannot authorize a relaunch", () => {
  const h = ready();
  candidate(h);
  h.hold(SELF);
  h.answerArt("off");
  const req = h.pendingRequest(SELF);
  h.advance(1600);
  assert.equal(h.launches.length, 0);
  h.respond(req);
  h.advance(0);
  assert.equal(h.launches.length, 0);
  assert.equal(h.artReplies.length, 0);
});

test("watch change cancels a scan and an unavailable HbbTV host is not reclaimed", () => {
  const h = ready();
  h.statuses.set("AppA", { running: true, visible: true });
  h.control("/watch?id=AppA");
  h.advance(4500);
  assert.equal(h.state().seen, true);
  h.statuses.set("AppA", { running: true, visible: false });
  h.hold("AppA");
  h.advance(300);
  const req = h.pendingRequest("AppA");
  assert.ok(req);
  h.control("/watch?id=org.tizen.hbbtv");
  h.respond(req);
  h.advance(12000);
  assert.equal(h.launches.length, 0);
  assert.equal(h.state().watched, "org.tizen.hbbtv");
  assert.equal(h.artReplies.length, 0);
});

test("watched app disappearance needs debounce and the same double Art guard", () => {
  const h = ready();
  h.statuses.set("AppA", { running: true, visible: true });
  h.control("/apps?ids=AppA");
  h.control("/watch?id=AppA");
  h.advance(4500);
  assert.equal(h.state().seen, true);
  h.statuses.set("AppA", { running: true, visible: false });
  h.advance(1799);
  assert.equal(h.artReplies.length, 0);
  h.advance(1);
  assert.equal(h.artReplies.length, 1);
  passFirst(h);
  h.answerArt("off");
  h.advance(0);
  assert.equal(h.launches.length, 1);
});

test("lifecycle starts once and exit cancels pending authorization", () => {
  const h = ready();
  h.api.onStart();
  assert.equal(h.servers.length, 1);
  assert.equal(h.art.starts, 1);
  candidate(h);
  passFirst(h);
  h.api.onExit();
  h.answerArt("off");
  h.advance(12000);
  assert.equal(h.launches.length, 0);
  assert.equal(h.art.stops, 1);
  assert.equal(h.servers[0].closed, true);
});

test("a buffered Art-on veto after the final off reply prevents commit", () => {
  const h = ready();
  candidate(h);
  passFirst(h);
  h.answerArt("off");
  assert.equal(h.launches.length, 0);
  h.setArt("on");
  h.advance(0);
  assert.equal(h.launches.length, 0);
});

test("missing or standby power status denies a relaunch despite fresh Art off", () => {
  for (const value of [undefined, "standby", "off", "ON"]) {
    const h = ready();
    candidate(h);
    h.setPowerState(value);
    h.answerArt("off");
    h.advance(0);
    assert.equal(h.launches.length, 0);
    assert.equal(h.artReplies.length, 0);
    assert.equal(h.state().guard.lastBlocked, "TV power state unavailable or not on");
  }
});

test("Art round trip preserves a known app with unavailable visibility", () => {
  const h = ready();
  h.statuses.set("Cobalt", { running: true, visible: false });
  h.control("/apps?ids=Cobalt");
  h.control("/watch?id=Cobalt");
  h.advance(5000);
  h.setArt("on");
  h.advance(10000);
  h.setArt("off");
  h.advance(10000);
  assert.equal(h.state().watched, "Cobalt");
  assert.equal(h.launches.length, 0);
  assert.equal(h.artReplies.length, 0);
});

test("non-Frame TVs open the launcher at boot and reclaim Home on the fast path", () => {
  const h = harness({ capability: false, cold: true });
  h.api.onStart();
  h.advance(2999);
  assert.equal(h.launches.length, 0, "waits for the boot delay");
  h.advance(1);
  assert.equal(h.launches.length, 1);
  assert.ok(h.state().guard.history.some((item) => item.kind === "launch" && item.detail === "boot"));
  h.advance(5000);
  h.statuses.set(SELF, { running: true, visible: false });
  h.advance(900);
  assert.equal(h.launches.length, 2, "hidden launcher comes back within a second");
  assert.equal(h.artReplies.length, 0);
});

test("non-Frame TVs return from a watched app without the Frame debounce", () => {
  const h = harness({ capability: false });
  h.api.onStart();
  h.advance(8000);
  h.statuses.set("AppA", { running: true, visible: true });
  h.statuses.set(SELF, { running: true, visible: false });
  h.control("/apps?ids=AppA");
  h.control("/watch?id=AppA");
  h.advance(600);
  assert.equal(h.state().seen, true);
  h.statuses.set("AppA", { running: true, visible: false });
  h.advance(1800);
  assert.equal(h.launches.length, 2);
});

test("apps already running when the inventory arrives are not mistaken for a new app", () => {
  const h = harness({ capability: false, cold: true });
  h.api.onStart();
  h.advance(3000);
  assert.equal(h.launches.length, 1);
  h.advance(600); // first snapshot runs before the launcher reports its apps
  h.statuses.set("AppB", { running: true, visible: false });
  h.control("/apps?ids=AppB");
  h.advance(2000);
  h.statuses.set(SELF, { running: true, visible: false });
  h.advance(900);
  assert.equal(h.launches.length, 2);
  assert.equal(h.state().watched, null);
});

test("a failed app status does not hold up Home on non-Frame TVs", () => {
  const h = harness({ capability: false, cold: true });
  h.api.onStart();
  h.advance(3000);
  h.statuses.set("AppB", { running: false, visible: false });
  h.control("/apps?ids=AppB");
  h.advance(3000);
  h.statuses.set("AppB", "error");
  h.statuses.set(SELF, { running: true, visible: false });
  h.advance(900);
  assert.equal(h.launches.length, 2);
});

test("an unresolved TV type still opens the launcher after the boot fallback", () => {
  const h = harness({ capability: "http-error", cold: true });
  h.api.onStart();
  h.advance(14999);
  assert.equal(h.launches.length, 0);
  h.advance(1);
  assert.equal(h.launches.length, 1);
  assert.equal(h.state().guard.capability, "unknown");
  h.advance(20000);
  assert.equal(h.launches.length, 1, "no reclaim while the type is unknown");
});

test("Frame TVs leave the boot launch to the guarded watcher", () => {
  const h = harness();
  h.api.onStart();
  h.advance(0);
  h.setArt("on");
  h.advance(20000);
  assert.equal(h.launches.length, 0);
});

// Seen on a 2022 Q60B (Tizen 6.5): a third-party player runs but never reports itself visible.
test("an app that never reports visible holds Home only while it is running", () => {
  const h = harness({ capability: false });
  h.api.onStart();
  h.advance(8000);
  assert.equal(h.launches.length, 1);
  h.statuses.set("AppA", { running: true, visible: false });
  h.control("/apps?ids=AppA");
  h.control("/watch?id=AppA");
  h.statuses.set(SELF, { running: true, visible: false });
  h.advance(20000);
  assert.equal(h.launches.length, 1, "an unseen running app is never interrupted");
  assert.equal(h.state().watched, "AppA");
  h.statuses.set("AppA", { running: false, visible: false }); // closed, e.g. with Back
  h.advance(1200);
  assert.equal(h.launches.length, 1, "a stop must hold before the watch is dropped");
  h.advance(1200);
  assert.equal(h.launches.length, 2);
  assert.ok(
    h.state().guard.history.some((item) => item.kind === "unwatched" && item.detail === "AppA stopped running"),
  );
  assert.equal(h.state().watched, null);
});

test("a watch survives the moment before the opened app covers the launcher", () => {
  const h = harness({ capability: false });
  h.api.onStart();
  h.advance(8000);
  h.statuses.set("AppA", { running: true, visible: false }); // already running in the background
  h.control("/apps?ids=AppA");
  h.advance(6000);
  h.control("/watch?id=AppA");
  h.advance(1500); // the launcher is still on screen while AppA comes up
  h.statuses.set(SELF, { running: true, visible: false });
  h.advance(20000);
  assert.equal(h.launches.length, 1, "the launcher must not cover the app it just opened");
  assert.equal(h.state().watched, "AppA");
});

test("a watch for an app that never opened clears while the launcher stays on screen", () => {
  const h = harness({ capability: false });
  h.api.onStart();
  h.advance(8000);
  h.control("/watch?id=AppA"); // the launch failed, so the launcher never left the screen
  h.advance(9000);
  assert.equal(h.state().watched, "AppA");
  h.advance(1500);
  assert.equal(h.state().watched, null);
});

test("a brief not-running reading does not drop a watched app", () => {
  const h = harness({ capability: false });
  h.api.onStart();
  h.advance(8000);
  h.statuses.set("AppA", { running: true, visible: false });
  h.control("/apps?ids=AppA");
  h.control("/watch?id=AppA");
  h.statuses.set(SELF, { running: true, visible: false });
  h.advance(5000);
  h.statuses.set("AppA", { running: false, visible: false });
  h.advance(600);
  h.statuses.set("AppA", { running: true, visible: false });
  h.advance(10000);
  assert.equal(h.launches.length, 1);
  assert.equal(h.state().watched, "AppA");
});

test("a watched app that never reports running is never covered", () => {
  // Status replies may say running:false for an app that is on screen; only a seen stop counts.
  const h = harness({ capability: false });
  h.api.onStart();
  h.advance(8000);
  h.statuses.set("AppA", { running: false, visible: false });
  h.control("/apps?ids=AppA");
  h.control("/watch?id=AppA");
  h.statuses.set(SELF, { running: true, visible: false });
  h.advance(30000);
  assert.equal(h.launches.length, 1);
  assert.equal(h.state().watched, "AppA");
});

test("an unseen watched app hands Home over to an app that reports visible", () => {
  const h = harness({ capability: false });
  h.api.onStart();
  h.advance(8000);
  h.statuses.set("AppA", { running: true, visible: false });
  h.statuses.set("AppB", { running: false, visible: false });
  h.control("/apps?ids=AppA,AppB");
  h.control("/watch?id=AppA");
  h.statuses.set(SELF, { running: true, visible: false });
  h.advance(5000);
  h.statuses.set("AppB", { running: true, visible: true }); // opened from Samsung Home
  h.advance(2500);
  assert.equal(h.state().watched, "AppB");
  assert.equal(h.state().seen, true);
  assert.equal(h.launches.length, 1);
  h.statuses.set("AppB", { running: true, visible: false }); // Home pressed in AppB
  h.advance(1800);
  assert.equal(h.launches.length, 2);
});

test("Frame TVs keep the Art guard after a watched app closes", () => {
  const h = ready();
  h.statuses.set("AppA", { running: true, visible: false });
  h.control("/apps?ids=AppA");
  h.control("/watch?id=AppA");
  h.advance(12000);
  assert.equal(h.artReplies.length, 0, "an unseen running app is left alone");
  h.statuses.set("AppA", { running: false, visible: false });
  h.advance(4500);
  assert.equal(h.launches.length, 0, "no launch without fresh Art replies");
  assert.equal(h.artReplies.length, 1);
});

test("native mode survives restart with no API polling, Art client or boot launch", () => {
  const h = ready();
  assert.equal(h.handoff("hold").code, 200);
  assert.equal(h.handoff("native").code, 200);
  h.control("/watch?id=AppB");
  h.control("/home");
  const requests = h.requests.length;
  h.advance(60000);
  assert.equal(h.launches.length, 0);
  assert.equal(h.requests.length, requests);
  const restarted = harness({ stored: h.stored, capability: false });
  restarted.api.onStart();
  restarted.advance(60000);
  assert.equal(restarted.state().homeControl.mode, "native");
  assert.equal(restarted.requests.length, 0);
  assert.equal(restarted.launches.length, 0);
  assert.equal(restarted.art.starts, 0);
});

test("a pending handoff survives restart with the watcher suppressed", () => {
  const h = ready();
  h.handoff("hold");
  const restarted = harness({ stored: h.stored, capability: false });
  restarted.api.onStart();
  restarted.control("/home");
  restarted.control("/watch?id=AppB");
  restarted.advance(60000);
  assert.equal(restarted.state().homeControl.mode, "hold");
  assert.equal(restarted.requests.length, 0);
  assert.equal(restarted.launches.length, 0);
});

test("handoff invalidates late Art replies and pending non-Frame boot timers", () => {
  const h = ready();
  candidate(h);
  passFirst(h);
  h.handoff("hold");
  h.answerArt("off");
  h.advance(60000);
  assert.equal(h.launches.length, 0);
  const plain = harness({ capability: false, cold: true });
  plain.api.onStart();
  plain.advance(0);
  plain.handoff("hold");
  plain.advance(60000);
  assert.equal(plain.launches.length, 0);
});

test("restore reenables normal watching only after a committed hold-to-watcher transition", () => {
  const h = harness({ capability: false, cold: true });
  h.api.onStart();
  h.advance(0);
  h.handoff("hold");
  h.handoff("native");
  assert.equal(h.handoff("watcher").code, 409, "native cannot skip the restore hold");
  h.handoff("hold", "c".repeat(32));
  h.handoff("watcher");
  h.advance(3000);
  assert.equal(h.state().homeControl.mode, "watcher");
  assert.equal(h.launches.length, 1);
});

test("mode control rejects browser requests, stale transactions and oversized bodies", () => {
  const h = ready();
  for (const overrides of [
    { method: "GET" },
    { headers: {} },
    {
      headers: {
        origin: "https://example.com",
        "x-aerotizen-home": "1",
        "content-type": "application/json",
      },
    },
  ]) {
    assert.notEqual(h.post({}, overrides).code, 200);
  }
  assert.equal(h.post("x".repeat(4097)).code, 413);
  assert.equal(h.post({ expected_mode: "native", mode: "hold" }).code, 409);
  assert.equal(h.state().homeControl.mode, "watcher");
});

test("missing persistence refuses the handoff; failed persistence blocks all launches", () => {
  const old = harness({ noPreference: true, capability: false });
  old.api.onStart();
  old.advance(0);
  assert.equal(old.handoff("hold").code, 409);
  assert.equal(old.state().homeControl.persistent, false);
  const h = harness({ failStorage: true, capability: false });
  h.api.onStart();
  h.advance(0);
  assert.equal(h.handoff("hold").code, 409);
  assert.equal(h.state().homeControl.mode, "blocked");
  h.advance(60000);
  assert.equal(h.launches.length, 0);
});

test("corrupt saved mode fails closed at service startup", () => {
  const stored = new Map([["aerotizen.home-routing.v1", "{bad json"]]);
  const h = harness({ stored, capability: false });
  h.api.onStart();
  h.advance(60000);
  assert.equal(h.state().homeControl.mode, "blocked");
  assert.equal(h.launches.length, 0);
  assert.equal(h.requests.length, 0);
});

test("startup diagnostics cannot restart native polling or launch an app", () => {
  const h = harness({ capability: false });
  h.api.onStart();
  h.advance(0);
  h.handoff("hold");
  h.handoff("native");
  const trace = { script_at: 123, marks: [{ name: "home-rendered", ms: 9 }] };
  const before = h.requests.length;
  h.control("/startup?data=" + encodeURIComponent(JSON.stringify(trace)));
  h.control("/startup?data={broken");
  h.advance(60000);
  assert.deepEqual(JSON.parse(JSON.stringify(h.state().startup)), trace);
  assert.equal(h.requests.length, before);
  assert.equal(h.launches.length, 0);
  assert.equal(h.art.starts, 0);
  assert.equal(h.state().homeControl.mode, "native");
});

test("diagnostics enforce read access and batch limits without changing native Home mode", () => {
  const h = harness({ capability: false });
  h.api.onStart();
  h.advance(0);
  h.handoff("hold");
  h.handoff("native");
  function request(method, url, headers, data) {
    const req = new EventEmitter();
    Object.assign(req, { method, url, headers });
    let code, body;
    h.servers[0].handler(req, {
      writeHead(value) {
        code = value;
      },
      end(value) {
        body = JSON.parse(value);
      },
    });
    if (data !== undefined) req.emit("data", typeof data === "string" ? data : JSON.stringify(data));
    req.emit("end");
    return { code, body };
  }
  const event = {
    id: "ui-event-1",
    at: 12,
    source: "ui",
    event: "ui.appcontrol",
    data: { password: "PRIVATE", action: "home" },
  };
  const before = h.requests.length;
  assert.equal(request("GET", "/diagnostics/logs", {}).code, 403);
  assert.equal(
    request("GET", "/diagnostics/logs", {
      origin: "https://evil.test",
      "x-aerotizen-diagnostics": "1",
    }).code,
    403,
  );
  assert.equal(request("POST", "/diagnostics/events", { origin: "https://evil.test" }, [event]).code, 403);
  assert.equal(request("POST", "/diagnostics/events", { origin: "null" }, [event]).code, 200);
  assert.equal(request("POST", "/diagnostics/events", {}, [Object.assign({}, event, { source: "service" })]).code, 400);
  assert.equal(request("POST", "/diagnostics/events", {}, Array(25).fill(event)).code, 400);
  assert.equal(request("POST", "/diagnostics/events", {}, "x".repeat(16385)).code, 413);
  assert.equal(
    request(
      "POST",
      "/diagnostics/events",
      {},
      {
        schema_version: 1,
        records: [event],
        version: "2.4.0",
        build: { build_id: "a".repeat(64) },
        health: { storage: "failed", discarded: 2 },
        queued: 1,
      },
    ).code,
    200,
  );
  const logs = request("GET", "/diagnostics/logs", { "x-aerotizen-diagnostics": "1" });
  assert.equal(logs.code, 200);
  assert.equal(logs.body.schema_version, 1);
  assert.equal(logs.body.ui.health.discarded, 2);
  assert.equal(logs.body.environment.tizen, "9.0.0");
  assert.ok(logs.body.records.some((item) => item.event === event.event));
  assert.ok(!JSON.stringify(logs.body).includes("PRIVATE"));
  h.advance(60000);
  assert.equal(h.requests.length, before);
  assert.equal(h.launches.length, 0);
  assert.equal(h.art.starts, 0);
  assert.equal(h.state().homeControl.mode, "native");
});

test("pending diagnostic storage does not delay Home requests or native mode control", () => {
  const saves = [],
    completions = [];
  const h = harness({
    capability: false,
    diagnosticsStorage: {
      load: (done) => done(null, null),
      save: (value, done) => {
        saves.push(value);
        completions.push(done);
      },
    },
  });
  h.api.onStart();
  h.advance(0);
  h.handoff("hold");
  h.handoff("native");
  assert.equal(saves.length, 0);
  h.advance(500);
  assert.equal(saves.length, 1);
  const before = h.requests.length;
  assert.equal(h.control("/home").homeControl.mode, "native");
  assert.equal(h.handoff("hold", "c".repeat(32)).code, 200);
  assert.equal(h.handoff("native", "c".repeat(32)).code, 200);
  h.advance(60000);
  assert.equal(saves.length, 1);
  assert.equal(h.requests.length, before);
  assert.equal(h.launches.length, 0);
  assert.equal(h.state().heartbeats, 0);
  let logs;
  h.servers[0].handler(
    { method: "GET", url: "/diagnostics/logs", headers: { "x-aerotizen-diagnostics": "1" } },
    {
      writeHead(status) {
        assert.equal(status, 200);
      },
      end(data) {
        logs = JSON.parse(data);
      },
    },
  );
  assert.ok(logs.records.some((item) => item.event === "service.request" && item.data.action === "home"));
  completions.shift()(null);
  h.advance(500);
  assert.equal(saves.length, 2);
});

test("the watcher starts and exports diagnostics when the optional IP Control module fails to load", () => {
  const h = harness({ capability: false, ipControlLoadError: new ReferenceError("PRIVATE") });
  h.api.onStart();
  h.advance(0);
  assert.equal(h.state().homeControl.mode, "watcher");
  const logs = h.control("/diagnostics/logs", { "x-aerotizen-diagnostics": "1" });
  const failure = logs.records.find(({ event }) => event === "ip_control.start_failed");
  assert.deepEqual(failure.data, { reason: "ip_control_initialization_failed", error: "ReferenceError" });
  h.advance(30000);
  assert.ok(h.state().heartbeats > 0);
});

test("repeated app query fields cannot clear inventory or an active watch", () => {
  const h = harness({ capability: false });
  h.api.onStart();
  h.control("/apps?ids=active.app,other.app");
  h.control("/watch?id=active.app");
  const before = h.control();
  for (const path of ["/watch?id=other.app&id=second.app", "/apps?ids=other.app&ids=second.app"]) {
    assert.equal(h.control(path).error, "Invalid app identifiers");
    const after = h.control();
    assert.deepEqual(after.apps, before.apps);
    assert.equal(after.watched, before.watched);
    assert.equal(after.epoch, before.epoch);
    assert.equal(after.watchAt, before.watchAt);
  }
  h.api.onExit();
});

// Q65B fork: the bound is 8 (was 4) to shorten the scan after Home while Samsung Home loads.
test("a slow app inventory is asked for a few statuses at a time", () => {
  const h = harness({ capability: false, cold: true });
  h.api.onStart();
  const ids = "abcdefghijklmnop".split("").map((letter) => "slow." + letter);
  ids.forEach((id) => h.statuses.set(id, { running: false, visible: false }));
  h.control("/apps?ids=" + ids.join(","));
  ids.forEach((id) => h.hold(id));
  // Q65B fork: +300 ms (one poll) because a non-Frame relaunch first reads the TV power state.
  h.advance(3300);
  h.control();
  assert.equal(h.launches.length, 1, "only the boot launch has happened");
  const statuses = () => h.requests.filter((item) => ids.some((id) => item.options.path.endsWith("/" + id)));
  assert.equal(statuses().length, 8, "at most eight status requests in flight");
  ids.slice(0, 8).forEach((id) => h.respond(h.pendingRequest(id)));
  assert.equal(statuses().filter((item) => !item.replied).length, 8, "eight unanswered at a time");
  assert.equal(
    statuses().some((item) => item.options.path.endsWith("/slow.i")),
    true,
  );
  h.hold(SELF);
  h.advance(2000);
  const waiting = statuses().filter((item) => !item.replied);
  assert.equal(waiting.length, 8, "no more than eight status requests were ever in flight");
  waiting.forEach((item) => h.respond(item));
  h.setArt("off");
  h.advance(1000);
  assert.equal(h.launches.length, 1, "a stalled inventory never launches on a guess");
  h.api.onExit();
});

// Q65B fork: 16 apps so the batch of 8 still gives two batches and the same deadlines as upstream.
const INVENTORY_IDS = "abcdefghijklmnop".split("").map((letter) => "inv." + letter);
function inventoryRequests(h) {
  return h.requests.filter((item) => INVENTORY_IDS.some((id) => item.options.path.endsWith("/" + id)));
}
function inFlight(h) {
  return inventoryRequests(h).filter((item) => !item.replied && !item.destroyed);
}
function registerInventory(h) {
  INVENTORY_IDS.forEach((id) => h.statuses.set(id, { running: false, visible: false }));
  h.control("/apps?ids=" + INVENTORY_IDS.join(","));
}
function answerInFlight(h) {
  inFlight(h).forEach((item) => h.respond(item));
  h.advance(0);
}
function guardKinds(h) {
  return h.state().guard.history.map((item) => item.kind);
}

test("Home returns when sixteen apps each answer in 1.1 s, which is slower than the 2 s status watchdog", () => {
  const h = harness({ capability: false });
  h.api.onStart();
  h.advance(3000);
  registerInventory(h);
  h.advance(3000);
  assert.equal(h.launches.length, 1);
  INVENTORY_IDS.forEach((id) => h.hold(id));
  h.statuses.set(SELF, { running: true, visible: false });
  for (let i = 0; i < 100 && !inFlight(h).length; i += 1) h.advance(50);
  assert.equal(inFlight(h).length, 8, "the first batch of eight is out");
  h.advance(1100);
  answerInFlight(h);
  assert.equal(inFlight(h).length, 8, "the second batch follows the replies");
  h.advance(1100);
  answerInFlight(h);
  assert.equal(h.launches.length, 2, "2.2 s of inventory still finishes in time to return Home");
  const kinds = guardKinds(h);
  assert.ok(!kinds.includes("scan-timeout"));
  assert.ok(!kinds.includes("slow-scan"));
});

test("a Frame relaunch waits for a slow but complete inventory and is blocked by an incomplete one", () => {
  for (const stuck of [false, true]) {
    const h = ready();
    registerInventory(h);
    candidate(h);
    INVENTORY_IDS.forEach((id) => h.hold(id));
    h.answerArt("off");
    h.advance(0);
    assert.equal(inFlight(h).length, 8, "the guard recheck asks eight apps at a time");
    h.advance(1100);
    answerInFlight(h);
    assert.equal(inFlight(h).length, 8);
    h.advance(1100);
    if (!stuck) {
      answerInFlight(h);
      assert.equal(h.artReplies.length, 1, "a complete inventory reaches the final Art read");
      h.answerArt("off");
      h.advance(0);
      assert.equal(h.launches.length, 1);
      continue;
    }
    const [unanswered, ...others] = inFlight(h);
    others.forEach((item) => h.respond(item));
    h.advance(0);
    assert.equal(inFlight(h).length, 1, "one app never answers");
    h.advance(900);
    assert.ok(unanswered.destroyed, "the deadline destroys the unanswered request");
    h.advance(10000);
    assert.equal(h.launches.length, 0, "an incomplete inventory blocks the Frame relaunch");
    const history = h.state().guard.history;
    assert.ok(history.some((item) => item.kind === "scan-timeout" && /timed out after 3000 ms/.test(item.detail)));
    assert.ok(history.some((item) => item.detail === "app inventory unavailable"));
  }
});

test("a Frame relaunch finishes when each reply is within its own timeout but the whole recheck takes over 6 s", () => {
  // Art off, eight inactive apps replying in 1.2 s (two batches), two fresh Art replies in 1.9 s.
  const h = ready();
  registerInventory(h);
  candidate(h);
  INVENTORY_IDS.forEach((id) => h.hold(id));
  h.advance(1900);
  h.answerArt("off");
  h.advance(0);
  assert.equal(inFlight(h).length, 8, "the first inventory batch is out");
  h.advance(1200);
  answerInFlight(h);
  assert.equal(inFlight(h).length, 8, "the second inventory batch follows");
  h.advance(1200);
  answerInFlight(h);
  assert.equal(h.artReplies.length, 1, "a complete inventory reaches the final Art read");
  h.advance(1900);
  h.answerArt("off");
  h.advance(0);
  assert.equal(h.launches.length, 1, "6.2 s of slow but valid replies still returns Home");
  assert.ok(!h.state().guard.history.some((item) => item.detail === "guard deadline"));
});

test("a timed-out inventory scan is logged where it happens and stops its requests", () => {
  const h = harness({ capability: false });
  h.api.onStart();
  h.advance(3000);
  registerInventory(h);
  h.advance(3000);
  INVENTORY_IDS.forEach((id) => h.hold(id));
  h.statuses.set(SELF, { running: true, visible: false });
  for (let i = 0; i < 100 && !inFlight(h).length; i += 1) h.advance(50);
  h.advance(3000);
  const timeouts = h.state().guard.history.filter((item) => item.kind === "scan-timeout");
  assert.equal(timeouts.length, 1);
  assert.match(timeouts[0].detail, /app inventory timed out after 3000 ms, 8 of 16 answered/);
  assert.ok(!guardKinds(h).includes("slow-scan"), "a timed-out scan is not also logged as slow");
  assert.equal(h.launches.length, 2, "a non-Frame TV still returns Home after an incomplete scan");
});

test("a scan is cancelled before busy is released and again when the state changes", () => {
  const h = harness({ capability: false });
  h.api.onStart();
  h.advance(3000);
  registerInventory(h);
  h.advance(3000);
  INVENTORY_IDS.forEach((id) => h.hold(id));
  // The launcher is hidden, the watcher has nothing to follow, and every status request stalls.
  h.statuses.set(SELF, { running: true, visible: false });
  h.statuses.set("slow.watch", { running: true, visible: false });
  let most = 0;
  const started = new Set();
  function sample() {
    const now = inFlight(h);
    now.forEach((item) => started.add(item));
    most = Math.max(most, now.length);
    assert.ok(now.length <= 8, "at most eight inventory requests are in flight across both scans");
  }
  for (let i = 0; i < 100 && !inFlight(h).length; i += 1) {
    h.advance(50);
    sample();
  }
  for (let i = 0; i < 100; i += 1) {
    h.advance(100);
    sample();
  }
  assert.equal(most, 8);
  assert.ok(
    h.state().guard.history.filter((item) => item.kind === "scan-timeout").length >= 2,
    "the next poll ran a second scan after the first one timed out",
  );
  assert.ok(
    inventoryRequests(h)
      .filter((item) => !item.replied)
      .every((item) => item.destroyed || inFlight(h).includes(item)),
  );
  // Leave while a scan is open: its queue stops and late replies start nothing new.
  const open = inFlight(h);
  assert.ok(open.length > 0);
  const before = inventoryRequests(h).length;
  h.control("/leave");
  assert.equal(inFlight(h).length, 0, "invalidation destroys the open requests");
  open.forEach((item) => h.respond(item));
  h.advance(10000);
  assert.equal(inventoryRequests(h).length, before, "no inventory request starts after /leave");
});

// Q65B fork: regression tests for the standby relaunch loop measured on the Q65B (6 relaunches in 12 s).
test("a non-Frame TV going to standby is not relaunched", () => {
  const h = harness({ capability: false });
  h.api.onStart();
  h.advance(8000);
  const before = h.launches.length;
  h.setPowerState("standby");
  h.statuses.set(SELF, { running: true, visible: false });
  h.advance(10000);
  assert.equal(h.launches.length, before, "no relaunch while the TV reports standby");
  assert.match(h.state().guard.lastBlocked, /TV power state: standby/);
  h.setPowerState("on");
  h.advance(1500);
  assert.equal(h.launches.length, before + 1, "Home works again once the TV is on");
});

test("relaunches that never make the launcher visible stop after three", () => {
  const h = harness({ capability: false });
  h.api.onStart();
  h.advance(4000);
  // The screen is switching off: every relaunch is accepted but the launcher never becomes visible.
  for (let step = 0; step < 300; step += 1) {
    h.statuses.set(SELF, { running: true, visible: false });
    h.advance(100);
  }
  assert.equal(h.launches.length, 1 + 3, "the confirmed launch, then three unconfirmed ones, then the brake holds");
  assert.match(h.state().guard.lastBlocked, /relaunch not confirmed 3 times/);
  h.statuses.set(SELF, { running: true, visible: true });
  h.advance(1000);
  assert.equal(h.state().unconfirmed, 0, "seeing the launcher resets the brake");
  h.statuses.set(SELF, { running: true, visible: false });
  h.advance(1500);
  assert.equal(h.launches.length, 5, "a real Home press is handled again");
});

// Q65B fork (M4): Safe Mode switch, waiting state, loop brake, boot gate and careful polling.
const setSwitch = (h, body, overrides = {}) => h.post(body, { url: SWITCH_URL, headers: {}, ...overrides });
const visibleSelf = (h, visible) => h.statuses.set(SELF, { running: true, visible });
function nonFrame(options = {}) {
  const h = harness({ capability: false, ...options });
  h.api.onStart();
  h.advance(0);
  return h;
}

test("the off switch is saved and a restarted service stays off without asking the TV", () => {
  const switchFile = new Map();
  const first = nonFrame({ switchFile });
  const reply = setSwitch(first, "off");
  assert.deepEqual(reply.value.watcherSwitch, { enabled: false, status: "saved" });
  assert.equal(reply.value.watching, false);
  const h = nonFrame({ switchFile });
  h.advance(60000);
  assert.equal(h.requests.length, 0);
  assert.equal(h.launches.length, 0);
  assert.equal(h.control("/watch?id=AppA").watching, false);
  assert.equal(h.control("/leave").leaving, true, "the Samsung Home button still gets its acknowledgement");
  const on = setSwitch(h, "on");
  assert.equal(on.value.watching, true);
  h.control("/home");
  h.advance(5000);
  assert.equal(h.launches.length, 1, "Home returns again without a restart");
});

test("an unreadable or damaged switch file pauses the watcher until it is turned on", () => {
  for (const options of [
    { switchFile: new Map([["aerotizen.watcher-switch.v1", "{broken"]]) },
    { switchFile: new Map([["aerotizen.watcher-switch.v1", '{"enabled":"yes"}']]) },
    { switchFile: new Map([["aerotizen.watcher-switch.v1", '{"enabled":true}']]), failSwitchRead: true },
    { noSwitchStorage: true, switchStoreFailed: true },
  ]) {
    const h = nonFrame(options);
    h.advance(10000);
    assert.deepEqual(h.state().watcherSwitch, { enabled: false, status: "unreadable" });
    assert.equal(h.requests.length, 0);
    assert.equal(h.launches.length, 0);
  }
  const switchFile = new Map([["aerotizen.watcher-switch.v1", "{broken"]]);
  const h = nonFrame({ switchFile });
  assert.deepEqual(setSwitch(h, "on").value.watcherSwitch, { enabled: true, status: "saved" });
});

test("a failed write never reports saved and never turns the watcher on", () => {
  const options = { capability: false };
  const h = harness(options);
  h.api.onStart();
  h.advance(0);
  options.failSwitchWrite = true;
  assert.deepEqual(setSwitch(h, "off").value.watcherSwitch, { enabled: false, status: "unsaved" });
  assert.deepEqual(setSwitch(h, "on").value.watcherSwitch, { enabled: false, status: "unsaved" });
  h.control("/home");
  h.advance(10000);
  assert.equal(h.launches.length, 0);
  const bare = nonFrame({ noSwitchStorage: true });
  assert.deepEqual(bare.state().watcherSwitch, { enabled: true, status: "default" });
  assert.deepEqual(setSwitch(bare, "off").value.watcherSwitch, { enabled: false, status: "unsaved" });
  assert.deepEqual(setSwitch(bare, "on").value.watcherSwitch, { enabled: true, status: "default" });
});

test("only the launcher page can change the switch", () => {
  const h = nonFrame();
  const refused = [
    [setSwitch(h, "off", { headers: { origin: "https://example.com" } }), 403],
    [setSwitch(h, "off", { method: "GET" }), 405],
    [setSwitch(h, "maybe"), 400],
    [setSwitch(h, "off".repeat(40)), 413],
  ];
  for (const [reply, code] of refused) assert.equal(reply.code, code);
  assert.equal(h.state().watching, true);
  for (const origin of ["null", "file://"]) {
    assert.equal(setSwitch(h, "off", { headers: { origin } }).code, 200);
  }
});

test("turning the switch off cancels a pending boot launch and a pending Frame relaunch", () => {
  const boot = harness({ capability: false, cold: true });
  boot.api.onStart();
  boot.advance(1000);
  setSwitch(boot, "off");
  boot.advance(60000);
  assert.equal(boot.launches.length, 0);
  const frame = ready();
  candidate(frame);
  passFirst(frame);
  setSwitch(frame, "off");
  frame.answerArt("off");
  frame.advance(60000);
  assert.equal(frame.launches.length, 0);
});

// The launcher is on screen, then something covers it; the page reports each return, as in real use.
function cover(h) {
  visibleSelf(h, true);
  h.advance(900);
  h.control("/home");
  h.advance(3000);
  visibleSelf(h, false);
  h.advance(3000);
}

test("the loop brake stops a fourth reclaim in a minute and waits, without taking the screen later", () => {
  const h = nonFrame();
  for (let i = 0; i < 4; i += 1) cover(h);
  h.advance(900);
  assert.equal(h.launches.length, 3);
  assert.equal(h.state().armed, false);
  h.advance(180000);
  assert.equal(h.launches.length, 3, "no timer takes the screen later");
  cover(h);
  assert.equal(h.launches.length, 4, "opening AeroTizen again restores Home return");
});

test("Home pressed inside a watched app is not counted by the loop brake", () => {
  const h = nonFrame();
  for (let i = 0; i < 5; i += 1) {
    visibleSelf(h, false);
    h.statuses.set("AppA", { running: true, visible: true });
    h.control("/watch?id=AppA");
    h.advance(3000);
    h.statuses.set("AppA", { running: true, visible: false });
    h.advance(2500);
    h.advance(600);
  }
  assert.equal(h.launches.length, 5);
});

test("an app opened right after service start is not covered by the boot launch", () => {
  const h = harness({ capability: false, cold: true });
  h.api.onStart();
  h.advance(1000);
  h.statuses.set("AppA", { running: true, visible: true });
  h.control("/watch?id=AppA");
  h.advance(30000);
  assert.equal(h.launches.length, 0);
});

test("a service restarted while the launcher is hidden waits until it is seen", () => {
  for (const capability of [false, true]) {
    const h = harness({ capability, cold: true });
    // Running but hidden: for example HDMI or live TV opened from the dock before the restart.
    visibleSelf(h, false);
    h.api.onStart();
    h.advance(0);
    h.setArt("off");
    h.advance(60000);
    assert.equal(h.launches.length, 0, String(capability));
    assert.equal(h.artReplies.length, 0, String(capability));
    visibleSelf(h, true);
    h.advance(900);
    visibleSelf(h, false);
    h.advance(5000);
    if (capability) {
      assert.equal(h.artReplies.length, 1);
    } else {
      assert.equal(h.launches.length, 1);
    }
  }
});

test("no boot launch long after TV start, with unknown uptime or unreadable launcher status", () => {
  for (const [options, status] of [
    [{ uptime: 121 }],
    [{ uptime: null }],
    [{}, "error"],
    [{}, { running: true, visible: false }],
  ]) {
    const h = harness({ capability: false, cold: true, ...options });
    if (status) h.statuses.set(SELF, status);
    h.api.onStart();
    h.advance(30000);
    assert.equal(h.launches.length, 0, JSON.stringify([options, status]));
  }
  const cold = harness({ capability: false, cold: true, uptime: 120 });
  cold.api.onStart();
  cold.advance(3600);
  assert.equal(cold.launches.length, 1);
});

test("an unreadable TV information reply blocks the relaunch until it can be read", () => {
  const h = nonFrame();
  h.setCapability("http-error");
  h.advance(10000);
  assert.equal(h.launches.length, 0);
  h.setCapability(false);
  h.advance(900);
  assert.equal(h.launches.length, 1);
});

test("a running app that cannot be read holds the reclaim; once it reports stopped, Home returns", () => {
  const h = nonFrame();
  visibleSelf(h, true);
  h.statuses.set("AppB", { running: true, visible: false });
  h.control("/apps?ids=AppB");
  h.advance(6000);
  h.statuses.set("AppB", "error");
  visibleSelf(h, false);
  h.advance(9000);
  assert.equal(h.launches.length, 0);
  h.statuses.set("AppB", { running: false, visible: false });
  h.advance(900);
  assert.equal(h.launches.length, 1);
});

test("an app that never reports its status cannot block Home for good", () => {
  const h = nonFrame();
  visibleSelf(h, true);
  h.statuses.set("AppB", { running: true, visible: false });
  h.control("/apps?ids=AppB");
  h.advance(6000);
  h.statuses.set("AppB", "error");
  visibleSelf(h, false);
  h.advance(9500);
  assert.equal(h.launches.length, 0);
  h.advance(2000);
  assert.equal(h.launches.length, 1);
});

test("changing the switch needs the launcher's private key; without a key only off is accepted", () => {
  const h = nonFrame();
  setSwitch(h, "off");
  for (const url of ["/control/watcher", "/control/watcher?k=" + "1".repeat(32)]) {
    assert.equal(setSwitch(h, "on", { url, headers: { origin: "null" } }).code, 403);
  }
  assert.equal(h.state().watching, false);
  const switchFile = new Map();
  const keyless = nonFrame({ noKey: true, switchFile });
  const off = setSwitch(keyless, "off", { url: "/control/watcher" });
  assert.deepEqual(off.value.watcherSwitch, { enabled: false, status: "unsaved" });
  assert.equal(setSwitch(keyless, "on").code, 403);
  assert.equal(switchFile.size, 0, "a restart brings the watcher back");
});

test("a boot launch that cannot be made yet is tried again, only inside the boot window", () => {
  const cases = [
    ["launcher status unreadable", (h) => h.statuses.set(SELF, "error")],
    ["TV not on yet", (h) => h.setPowerState("standby")],
    ["TV API not answering", (h) => (h.statuses.set(SELF, "error"), h.setCapability("http-error"))],
  ];
  const recover = (h) => {
    h.statuses.set(SELF, { running: false, visible: false });
    h.setPowerState("on");
    h.setCapability(false);
  };
  for (const [label, fail] of cases) {
    for (const insideWindow of [true, false]) {
      const h = harness({ capability: false, cold: true });
      fail(h);
      h.api.onStart();
      h.advance(17000);
      assert.equal(h.launches.length, 0, label);
      if (!insideWindow) h.setUptime(121);
      recover(h);
      h.advance(60000);
      assert.equal(h.launches.length > 0, insideWindow, label);
    }
    // Also inside the uptime window, a retry stops soon after the service started.
    const slow = harness({ capability: false, cold: true });
    fail(slow);
    slow.api.onStart();
    slow.advance(31000);
    recover(slow);
    slow.advance(60000);
    assert.equal(slow.launches.length, 0, label);
  }
});

test("an app opened while the saved choices are still loading keeps Home return", () => {
  const h = harness({ capability: false, cold: true, slowStores: 500 });
  h.api.onStart();
  h.statuses.set("AppA", { running: true, visible: true });
  assert.equal(h.control("/watch?id=AppA").watching, false);
  h.advance(5000);
  assert.equal(h.state().watched, "AppA");
  h.statuses.set("AppA", { running: true, visible: false });
  h.advance(2500);
  assert.equal(h.launches.length, 1);
});

test("an on that cannot be read back is not left saved as on", () => {
  const switchFile = new Map([["aerotizen.watcher-switch.v1", '{"enabled":false}']]);
  const options = { capability: false, switchFile };
  const h = harness(options);
  h.api.onStart();
  h.advance(0);
  let reads = 0;
  Object.defineProperty(options, "failSwitchRead", { get: () => ++reads === 1 });
  assert.equal(setSwitch(h, "on").value.watcherSwitch.enabled, false);
  assert.equal(switchFile.get("aerotizen.watcher-switch.v1"), '{"enabled":false}');
});

test("a watched app that stays on screen is polled less often and Home is still noticed", () => {
  const h = nonFrame();
  h.statuses.set("AppA", { running: true, visible: true });
  h.control("/watch?id=AppA");
  h.advance(15000);
  const before = h.requests.length;
  h.advance(12000);
  assert.ok(h.requests.length - before <= 24, "at most two requests a second");
  h.statuses.set("AppA", { running: true, visible: false });
  const hiddenAt = h.now();
  h.advance(4000);
  assert.equal(h.launches.length, 1);
  assert.ok(h.launches[0].at - hiddenAt <= 1500 + 1000 + 600);
});

test("a confirmed relaunch is timed and local metrics are given only to the developer log request", () => {
  const h = nonFrame();
  h.advance(3600);
  h.advance(900);
  assert.equal(h.launches.length, 1);
  const logs = h.control("/diagnostics/logs", { "x-aerotizen-diagnostics": "1" });
  const confirmed = logs.records.find(({ event }) => event === "watcher.confirmed");
  assert.ok(confirmed.data.duration_ms >= 0);
  assert.ok(logs.context.watcher_api_requests > 0);
  assert.equal(logs.context.watcher_rss_bytes, undefined, "no process object in this runtime");
  assert.equal(h.state().context, undefined);
});

const notFound = () => {
  throw Object.assign(new Error("no such app"), { name: "NotFoundError" });
};

test("coexistence: with the earlier launcher installed the Watcher takes no port and launches nothing", () => {
  const asked = [];
  const h = harness({ capability: false, cold: true, appInfo: (id) => asked.push(id) && { id } });
  h.api.onStart();
  h.advance(60000);
  assert.deepEqual(asked, ["DclHome001.Home"]);
  assert.equal(h.servers.length, 0);
  assert.equal(h.requests.length, 0);
  assert.equal(h.launches.length, 0);
  h.api.onExit();
});

for (const [name, appInfo] of [
  ["not installed", notFound],
  [
    "unanswerable",
    () => {
      throw Object.assign(new Error("denied"), { name: "SecurityError" });
    },
  ],
  ["unavailable", undefined],
]) {
  test(`coexistence: another launcher ${name} leaves the Watcher working`, () => {
    const h = harness({ capability: false, cold: true, appInfo });
    h.api.onStart();
    h.advance(3000);
    assert.equal(h.servers.length, 1);
    assert.equal(h.launches.length, 1);
  });
}

test("coexistence: a busy port stops watching without throwing, and recovers when the port is free", () => {
  const h = harness({ capability: false, cold: true });
  h.api.onStart();
  const [server] = h.servers;
  let listens = 0;
  server.listen = () => {
    listens += 1;
  };
  server.emit("error", Object.assign(new Error("in use"), { code: "EADDRINUSE" }));
  h.advance(29000);
  assert.equal(h.launches.length, 0, "no boot launch while another service owns the port");
  h.advance(1000);
  assert.equal(listens, 1, "tries again after 30 seconds");
  server.emit("error", Object.assign(new Error("still in use"), { code: "EADDRINUSE" }));
  h.advance(30000);
  assert.equal(listens, 2);
  assert.equal(h.launches.length, 0);
  assert.equal(h.keyActivations(), 0, "no key while another program holds the port");
  server.emit("listening");
  assert.equal(h.keyActivations(), 1, "the key is published once the port is owned");
  h.advance(3000);
  assert.equal(h.launches.length, 1);
});

test("on exit the launcher key is revoked before the server stops listening", () => {
  const h = harness({ capability: false, cold: true });
  h.api.onStart();
  h.servers[0].emit("listening");
  assert.equal(h.keyActivations(), 1);
  h.api.onExit();
  assert.deepEqual(h.exitOrder, ["revoke", "close"]);
});

test("coexistence: another server error, or one while listening, neither stops watching nor listens again", () => {
  const h = harness({ capability: false, cold: true });
  h.api.onStart();
  const [server] = h.servers;
  let listens = 0;
  server.listen = () => {
    listens += 1;
  };
  server.emit("error", Object.assign(new Error("too many files"), { code: "EMFILE" }));
  server.listening = true;
  server.emit("error", Object.assign(new Error("in use"), { code: "EADDRINUSE" }));
  h.advance(60000);
  assert.equal(listens, 0);
  assert.ok(h.launches.length >= 1);
});

test("coexistence: exit while the port is busy cancels the retry", () => {
  const h = harness({ capability: false, cold: true });
  h.api.onStart();
  let listens = 0;
  h.servers[0].listen = () => {
    listens += 1;
  };
  h.servers[0].emit("error", Object.assign(new Error("in use"), { code: "EADDRINUSE" }));
  h.api.onExit();
  h.advance(120000);
  assert.equal(listens, 0);
});

test("only the launcher can read or steer the Watcher", () => {
  const h = ready();
  const send = (url, headers) => {
    let code, sent, body;
    h.servers[0].handler(
      { method: "GET", url, headers },
      {
        writeHead(status, values) {
          code = status;
          sent = values;
        },
        end(value) {
          body = JSON.parse(value);
        },
      },
    );
    return { code, origin: sent["Access-Control-Allow-Origin"], body };
  };
  const key = "k=" + SWITCH_KEY;
  const before = JSON.stringify(h.state());
  const refused = [
    ["a web page, even with the key", "?" + key, { origin: "https://evil.example" }],
    ["a sandboxed frame without the key", "", { origin: "null" }],
    ["an image or link without an origin or key", "", {}],
    ["a wrong key", "?k=" + "1".repeat(32), { origin: "file://" }],
  ];
  for (const [who, query, headers] of refused) {
    for (const path of ["/", "/home", "/leave", "/watch", "/apps"]) {
      const reply = send(path + query, headers);
      assert.equal(reply.code, 403, who + " " + path);
      assert.deepEqual(Object.keys(reply.body), ["error"], who + " reads nothing");
      assert.notEqual(reply.origin, "*");
    }
  }
  assert.equal(send("/", { origin: "https://evil.example" }).origin, undefined);
  assert.equal(JSON.stringify(h.state()), before, "nothing changed");
  for (const origin of ["null", "file://"]) {
    const reply = send("/?" + key, { origin });
    assert.equal(reply.code, 200);
    assert.equal(reply.origin, origin);
  }
  assert.equal(send("/?" + key, {}).code, 200);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log("PASS " + name);
  } catch (error) {
    failed += 1;
    console.error("FAIL " + name + "\n" + error.stack);
  }
}
console.log(`${tests.length - failed}/${tests.length} watcher integration tests passed`);
if (failed) process.exitCode = 1;
