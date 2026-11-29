// Q65B fork: tests for the dock entries, web links, removed features and privacy guarantees.
// They replace tests/continue_watching.test.cjs (feature removed) and cover the new code paths.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { loadTypeScript } = require("./helpers/load_typescript.cjs");
const { createTestSettings } = require("./helpers/settings.cjs");

const root = path.resolve(__dirname, "..");
const read = (file) => readFileSync(path.join(root, file), "utf8");
const plain = (value) => JSON.parse(JSON.stringify(value));
const { launcherConfig: config } = loadTypeScript("launcher/src/launcherConfig.ts");
const dock = loadTypeScript("launcher/src/shared/dock/dockEntries.ts");
const { normalizeWebUrl } = loadTypeScript("launcher/src/services/preferences/normalizeSettings.ts");
const { createSettingsActions } = loadTypeScript("launcher/src/settings/state/createSettingsActions.ts");
const { createStore } = loadTypeScript("launcher/src/shared/state/createStore.ts");
const { createAppsService } = loadTypeScript("launcher/src/services/createAppsService.ts");
const { createContinueWatchingService } = loadTypeScript("launcher/src/services/createContinueWatchingService.ts");
const { createDisabledLauncherUpdates } = loadTypeScript("launcher/src/services/createDisabledLauncherUpdates.ts");

const hdmi = (number, extra = {}) => ({ type: "HDMI", number, connected: false, ...extra });

test("dock entry IDs parse to PS5, inputs and web links and stay within the saved-ID character set", () => {
  assert.deepEqual(plain(dock.parseDockEntry(config, "__ps5")), { kind: "ps5" });
  assert.deepEqual(plain(dock.parseDockEntry(config, "__in.HDMI.2")), { kind: "input", type: "HDMI", number: 2 });
  assert.deepEqual(plain(dock.parseDockEntry(config, "__web.k4dnpl")), { kind: "web", linkId: "k4dnpl" });
  for (const id of ["org.tizen.browser", "__web.", "__in.HDMI", "__in.hdmi.2", "__fire", ""]) {
    assert.equal(dock.parseDockEntry(config, id), null, id);
  }
  for (const id of ["__ps5", dock.inputEntryId(config, hdmi(3)), dock.webLinkEntryId(config, { id: "abc123" })]) {
    assert.match(id, /^[A-Za-z0-9_.-]{1,200}$/, "saved IDs must survive settings normalization");
  }
});

test("PS5 resolves by name on any HDMI port, preferring a connected match; inputs resolve by port", () => {
  const sources = [hdmi(1), hdmi(2, { editName: "PlayStation 5" }), hdmi(3, { editName: "PS5", connected: true })];
  const label = (source) => source.editName || "HDMI " + source.number;
  assert.equal(dock.findDockSource(config, { kind: "ps5" }, sources, label).number, 3);
  assert.equal(dock.findDockSource(config, { kind: "ps5" }, sources.slice(0, 2), label).number, 2);
  assert.equal(dock.findDockSource(config, { kind: "ps5" }, [hdmi(1), hdmi(2)], label), null, "no port is assumed");
  const renamed = (source) => (source.number === 1 ? "ps 5" : "HDMI " + source.number);
  assert.equal(dock.findDockSource(config, { kind: "ps5" }, [hdmi(1), hdmi(2)], renamed).number, 1);
  assert.equal(dock.findDockSource(config, { kind: "input", type: "HDMI", number: 1 }, sources, label).number, 1);
  assert.equal(dock.findDockSource(config, { kind: "input", type: "HDMI", number: 4 }, sources, label), null);
});

test("web link entries are visible only while the link is saved", () => {
  const links = [{ id: "a1", name: "Rai", url: "https://www.rai.it" }];
  assert.equal(dock.isDockEntryVisible(config, "__web.a1", { webLinks: links, folders: [] }), true);
  assert.equal(dock.isDockEntryVisible(config, "__web.zz", { webLinks: links, folders: [] }), false);
  assert.equal(dock.isDockEntryVisible(config, "__ps5", { webLinks: [], folders: [] }), true);
  assert.equal(
    dock.isDockEntryVisible(config, "org.tizen.browser", { webLinks: links, folders: [] }),
    false,
    "apps are not dock entries",
  );
  const id = dock.createWebLinkId(links);
  assert.match(id, /^[a-z0-9]{1,16}$/);
  assert.notEqual(id, "a1");
});

test("web addresses accept http(s) only and gain https:// when typed without a scheme", () => {
  assert.equal(normalizeWebUrl("it.wikipedia.org"), "https://it.wikipedia.org");
  assert.equal(normalizeWebUrl("  https://www.rai.it/raiplay  "), "https://www.rai.it/raiplay");
  assert.equal(normalizeWebUrl("http://example.com"), "http://example.com");
  for (const value of [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "ftp://x.org",
    "no dots",
    "localhost",
    "",
    null,
    5,
  ]) {
    assert.equal(normalizeWebUrl(value), null, String(value));
  }
  assert.equal(normalizeWebUrl("https://" + "a".repeat(500) + ".com"), null, "length is capped");
});

test("saved web links are validated, de-duplicated and capped; removed features stay off", () => {
  const stored = {
    webLinks: [
      { id: "a1", name: "  Rai  ", url: "rai.it" },
      { id: "a1", name: "Duplicate", url: "https://x.org" },
      { id: "BAD ID", name: "Bad", url: "https://x.org" },
      { id: "b2", name: "", url: "https://x.org" },
      { id: "c3", name: "Script", url: "javascript:void(0)" },
      ...Array.from({ length: 40 }, (_, index) => ({ id: "n" + index, name: "N" + index, url: "https://n.org" })),
    ],
    showWeather: true,
    weatherPhoto: true,
    continueWatching: true,
    homeLayout: "cinema",
  };
  const settings = createTestSettings();
  settings.update(stored);
  const snapshot = settings.getSnapshot();
  assert.deepEqual(plain(snapshot.webLinks[0]), { id: "a1", name: "Rai", url: "https://rai.it" });
  assert.equal(snapshot.webLinks.length, 24);
  assert.equal(snapshot.showWeather, false);
  assert.equal(snapshot.weatherPhoto, false);
  assert.equal(snapshot.continueWatching, false);
  assert.equal(snapshot.homeLayout, "standard");
  assert.equal(Object.isFrozen(snapshot.webLinks), true);
  settings.update({ background: snapshot.background });
  assert.equal(settings.getSnapshot().webLinks, snapshot.webLinks, "unchanged links keep their identity");
});

test("adding a web link saves it and appends it to the dock; removing it clears both", () => {
  const settings = createTestSettings();
  settings.update({ home: ["__ps5", "org.tizen.browser"] });
  const view = createStore({ colourPicker: null, mounted: true, open: true, openedAt: 0 });
  const actions = createSettingsActions(settings, { config, applyBackground() {} }, view, (action) => action());
  assert.equal(actions.addWebLink("Wiki", "javascript:alert(1)"), false);
  assert.equal(settings.getSnapshot().webLinks.length, 0);
  assert.equal(actions.addWebLink("", "www.rai.it/news"), true);
  const [link] = settings.getSnapshot().webLinks;
  assert.equal(link.name, "rai.it", "an empty name falls back to the host");
  assert.equal(link.url, "https://www.rai.it/news");
  assert.deepEqual(plain(settings.getSnapshot().home), ["__ps5", "org.tizen.browser", "__web." + link.id]);
  actions.removeWebLink(link.id);
  assert.deepEqual(plain(settings.getSnapshot().webLinks), []);
  assert.deepEqual(plain(settings.getSnapshot().home), ["__ps5", "org.tizen.browser"]);
});

test("app discovery lists the browser as Internet, hides system pages and builds the default dock in order", () => {
  const requests = [];
  const service = createAppsService({
    config,
    catalog: { preloadedStoreId: (id) => (/^org\.tizen\.(netflix-app|primevideo)$/.test(id) ? "store" : null) },
    platform: {
      cacheInventory: false,
      readInstalled(done) {
        requests.push(done);
        return () => {};
      },
      launch() {},
      openStore() {},
      openUrl() {},
      playFireplace() {},
      dispose() {},
    },
    storage: { getItem: () => null, setItem() {} },
  });
  service.load();
  requests[0]([
    { id: "org.tizen.browser", name: "Browser", packageId: "org.tizen.browser" },
    { id: "9Ur5IzDKqV.TizenYouTube", name: "YouTube", packageId: "9Ur5IzDKqV" },
    { id: "org.tizen.netflix-app", name: "Netflix", packageId: "org.tizen.netflix-app" },
    { id: "org.tizen.primevideo", name: "Prime Video", packageId: "org.tizen.primevideo" },
    { id: "2022ePop01.SmartTV", name: "2022.SmartTV.Pontus", packageId: "2022ePop01" },
    { id: "w2VwCK465D.OTApp", name: "Samsung TV Plus Privacy Settings", packageId: "w2VwCK465D" },
    { id: "rJeHak5zRg.Spotify", name: "Spotify", packageId: "rJeHak5zRg" },
  ]);
  const apps = service.getSnapshot().all;
  assert.equal(apps.find((app) => app.id === "org.tizen.browser").name, "Internet");
  const reported = service.getSnapshot().realIds;
  for (const id of ["111299001912", "3201606009684", "3202010022079", "3201907018807"]) {
    assert.ok(reported.includes(id), "watcher inventory uses the TV's visibility ID " + id);
  }
  assert.equal(
    apps.some((app) => /Pontus|Privacy Settings/.test(app.name)),
    false,
  );
  assert.deepEqual(service.defaultHome(), [
    "__ps5",
    "9Ur5IzDKqV.TizenYouTube",
    "org.tizen.netflix-app",
    "org.tizen.primevideo",
    "rJeHak5zRg.Spotify",
    "org.tizen.browser",
  ]);
});

test("Continue Watching stays inert even when old storage enabled it", () => {
  const settings = createTestSettings();
  settings.update({ continueWatching: true, continueWatchingApps: ["video.app"] });
  const timers = { setTimeout: () => assert.fail("no feed timers"), clearTimeout() {} };
  const service = createContinueWatchingService({
    apps: {
      getSnapshot: () => ({ inventory: [{ id: "video.app", name: "Video" }], ready: true }),
      subscribe: () => () => {},
      subscribeDiscovery: () => () => {},
    },
    clock: { subscribe: () => () => {} },
    elapsed: () => 0,
    now: () => 0,
    settings,
    providers: [],
    timers,
    platform: {
      isAvailable: () => true,
      isHidden: () => false,
      subscribeVisibility: () => () => {},
    },
  });
  service.start();
  service.refresh(true);
  assert.deepEqual(plain(service.getSnapshot().items), []);
  assert.deepEqual(plain(service.getSnapshot().sources), []);
  service.dispose();
  assert.match(read("launcher/src/index.ts"), /providers: \[\],/, "the launcher installs no feed providers");
});

test("the update notice never makes a request and reports no newer version", async () => {
  const original = globalThis.XMLHttpRequest;
  globalThis.XMLHttpRequest = function () {
    assert.fail("no update request");
  };
  try {
    const updates = createDisabledLauncherUpdates("3.4.1001");
    await updates.check();
    updates.checkNow();
    updates.acknowledge();
    assert.deepEqual(plain(updates.getSnapshot()), {
      check: "idle",
      installedVersion: "3.4.1001",
      latestVersion: null,
      releaseNotes: [],
      unread: false,
    });
  } finally {
    globalThis.XMLHttpRequest = original;
  }
});

test("privacy: no update checker, weather platform or feed providers are wired; CSP limits connections", () => {
  const index = read("launcher/src/index.ts");
  assert.doesNotMatch(index, /createLauncherUpdates\(/);
  assert.doesNotMatch(index, /createWeatherPlatform\(/);
  assert.doesNotMatch(index, /Stremio|SamsungContinueWatchingProvider\(/);
  const html = read("launcher/index.html");
  assert.match(
    html,
    /Content-Security-Policy" content="connect-src 'self' http:\/\/127\.0\.0\.1:\* http:\/\/localhost:\*"/,
  );
  assert.match(read("launcher/config.xml"), /version="3\.19\.1"/);
});

test("the home controller appends the + tile, opens Settings on Apps and activates dock entries", () => {
  globalThis.document = { hidden: false, documentElement: { dir: "ltr" } };
  globalThis.window = { setTimeout, clearTimeout };
  const { createHomeController } = loadTypeScript("launcher/src/home/state/createHomeController.ts");
  const settings = createTestSettings();
  settings.update({
    home: ["__ps5", "org.tizen.browser", "__web.a1", "__in.HDMI.1"],
    webLinks: [{ id: "a1", name: "Rai", url: "https://www.rai.it" }],
  });
  const calls = [];
  const sources = [hdmi(1), hdmi(2, { editName: "PlayStation 5", connected: true })];
  const runtime = {
    config,
    apps: {
      byId: (id) => (id === "org.tizen.browser" ? { id, name: "Internet" } : null),
      launch: (app) => calls.push(["launch", app.id]),
      openUrl: (url) => calls.push(["openUrl", url]),
      openStore: () => calls.push(["store"]),
    },
    inputs: {
      getSnapshot: () => ({ sources, visibleSources: [] }),
      label: (source) => source.editName || "HDMI " + source.number,
      show: (source) => calls.push(["show", source.type + " " + source.number]),
    },
    settingsUi: {
      isOpen: () => false,
      open: () => calls.push(["open"]),
      openAt: (category) => calls.push(["openAt", category]),
    },
    homewatch: {},
    hideToast() {},
    toast: (message) => calls.push(["toast", message]),
    translate: (key) => key,
  };
  const inventory = createStore({
    apps: [{ id: "org.tizen.browser", name: "Internet" }],
    inputs: [],
    items: [],
    ready: true,
  });
  const ref = () => ({ current: null });
  const controller = createHomeController(
    {
      runtime,
      settings,
      inventory,
      nodes: new Map(),
      rows: ref(),
      viewport: ref(),
      appItems: ref(),
      appViewport: ref(),
      continueItems: ref(),
      continueViewport: ref(),
      showMoveInstructions() {},
    },
    (action) => action(),
  );
  controller.bridge.focus();
  assert.equal(controller.state.getSnapshot().selected, "app:__ps5", "focus starts on the first dock entry, not +");
  controller.activate("app:__ps5");
  controller.activate("app:org.tizen.browser");
  controller.activate("app:__web.a1");
  controller.activate("app:__in.HDMI.1");
  controller.activate("app:__in.HDMI.3");
  controller.activate("dock-add");
  assert.deepEqual(calls, [
    ["show", "HDMI 2"],
    ["launch", "org.tizen.browser"],
    ["openUrl", "https://www.rai.it"],
    ["show", "HDMI 1"],
    ["toast", "dock.inputMissing"],
    ["openAt", "apps"],
  ]);
  sources[1] = hdmi(2, { editName: "PlayStation 5", connected: false });
  calls.length = 0;
  controller.activate("app:__ps5");
  assert.deepEqual(calls, [["show", "HDMI 2"]], "a recognised PS5 port is still selected when the console is off");
  sources.splice(0, 2, hdmi(1), hdmi(2));
  calls.length = 0;
  controller.activate("app:__ps5");
  assert.deepEqual(calls, [["toast", "dock.ps5Missing"]]);
});

// ---- 3.5.0: dock scrolling, Spotify, personal wallpapers ----
const { revealHorizontalItem } = loadTypeScript("launcher/src/home/state/horizontalScroll.ts");
const { normalizeSettings } = loadTypeScript("launcher/src/services/preferences/normalizeSettings.ts");
const { createBackgrounds } = loadTypeScript("launcher/src/backgrounds/createBackgrounds.ts");
const wallpaperFiles = loadTypeScript("launcher/src/shared/wallpaper/wallpaperFiles.ts");

// A horizontal dock track: cards of `width` with `gap`, the "+" tile last, inside a 1792 px viewport.
const fakeTrack = (count, width = 400, gap = 32, viewport = 1792) => {
  const items = Array.from({ length: count + 1 }, (_, index) => ({
    offsetLeft: index * (width + gap),
    offsetWidth: width,
  }));
  return { items, track: { clientWidth: viewport, scrollWidth: (count + 1) * width + count * gap } };
};

test("regression: every dock entry and the + tile end fully visible with 5, 10, 15 and 20 apps", () => {
  for (const count of [5, 10, 15, 20]) {
    for (const width of [184, 308, 400]) {
      const { items, track } = fakeTrack(count, width);
      let offset = 0;
      // Walk right to the + tile, then back left to the first entry, as the remote does.
      const order = [...items.keys(), ...[...items.keys()].reverse()];
      for (const index of order) {
        const item = items[index];
        offset = revealHorizontalItem(track, item, offset, false);
        assert.ok(item.offsetLeft - offset >= 0, `left edge visible: ${count} apps, card ${index}, ${width}px`);
        assert.ok(
          item.offsetLeft + item.offsetWidth - offset <= track.clientWidth,
          `right edge visible: ${count}/${index}`,
        );
        assert.ok(offset >= 0 && offset <= track.scrollWidth - Math.min(track.scrollWidth, track.clientWidth) + 0.5);
      }
    }
  }
});

test("regression: selecting the + tile scrolls the dock rail (it was left off screen)", () => {
  globalThis.document = { hidden: false, documentElement: { dir: "ltr" } };
  globalThis.window = { setTimeout, clearTimeout };
  const { createHomeController } = loadTypeScript("launcher/src/home/state/createHomeController.ts");
  const settings = createTestSettings();
  const home = ["__ps5", "a1.app", "a2.app", "a3.app", "a4.app", "a5.app"];
  settings.update({ home, homeAppLayout: "scroll" });
  const { items, track } = fakeTrack(home.length);
  const rect = (left, width) => ({ left, right: left + width, top: 0, bottom: 300, width, height: 300 });
  const nodes = new Map();
  [...home.map((id) => "app:" + id), "dock-add"].forEach((key, index) => {
    const item = items[index];
    nodes.set(key, {
      ...item,
      contains: () => true,
      ownerDocument: { activeElement: null },
      closest: () => null,
      getBoundingClientRect: () => rect(item.offsetLeft, item.offsetWidth),
    });
  });
  const element = (value) => ({ current: { ...value, getBoundingClientRect: () => rect(0, 1920) } });
  const runtime = {
    config,
    apps: { byId: (id) => ({ id, name: id }) },
    inputs: { getSnapshot: () => ({ sources: [], visibleSources: [] }) },
    settingsUi: { isOpen: () => false },
    homewatch: {},
    hideToast() {},
  };
  const inventory = createStore({
    apps: home.slice(1).map((id) => ({ id, name: id })),
    inputs: [],
    items: [],
    ready: true,
  });
  const controller = createHomeController(
    {
      runtime,
      settings,
      inventory,
      nodes,
      rows: element({}),
      viewport: element({ scrollTop: 0 }),
      appItems: element(track),
      appViewport: element({}),
      continueItems: { current: null },
      continueViewport: { current: null },
      showMoveInstructions() {},
    },
    (action) => action(),
  );
  controller.bridge.focus();
  controller.select("dock-add", true);
  const offset = controller.state.getSnapshot().appOffset;
  const plus = items[items.length - 1];
  assert.ok(offset > 0, "the rail moved");
  assert.ok(plus.offsetLeft + plus.offsetWidth - offset <= track.clientWidth, "+ is fully visible");
});

test("Spotify is added once to an existing dock after Prime Video, respecting later removal", () => {
  const installed = ["9Ur5IzDKqV.TizenYouTube", "org.tizen.primevideo", "rJeHak5zRg.Spotify", "org.tizen.browser"];
  const userDock = ["__ps5", "9Ur5IzDKqV.TizenYouTube", "org.tizen.primevideo", "org.tizen.browser", "__web.k4dnpl"];
  assert.deepEqual(dock.migrateDock(config, userDock, installed, 0), [
    "__ps5",
    "9Ur5IzDKqV.TizenYouTube",
    "org.tizen.primevideo",
    "rJeHak5zRg.Spotify",
    "org.tizen.browser",
    "__web.k4dnpl",
  ]);
  assert.deepEqual(dock.migrateDock(config, ["__ps5", "org.tizen.browser"], installed, 0), [
    "__ps5",
    "rJeHak5zRg.Spotify",
    "org.tizen.browser",
  ]);
  assert.deepEqual(dock.migrateDock(config, userDock, installed.slice(0, 2), 0), userDock, "not installed: unchanged");
  assert.equal(dock.migrateDock(config, userDock, installed, 2), null, "already migrated: the user's choice stays");
});

test("wallpaper settings validate the stored image, adjustments and fit", () => {
  const locale = { timeFormat: () => "24", tempUnit: () => "C" };
  const { DEFAULT_SETTINGS } = loadTypeScript("launcher/src/services/preferences/defaults.ts");
  const read = (saved) => normalizeSettings(saved, DEFAULT_SETTINGS, locale, { MIN: 0.25, MAX: 3 });
  const uri = "file:///opt/usr/home/owner/apps_rw/BlankDeck1/data/wallpaper-1795700000000.jpg";
  const good = read({
    customImage: { file: "wallpaper-1795700000000.jpg", uri },
    wallpaperBrightness: 63,
    wallpaperBlur: 99,
    wallpaperFit: "contain",
  });
  assert.deepEqual(plain(good.customImage), { file: "wallpaper-1795700000000.jpg", uri });
  assert.equal(good.wallpaperBrightness, 63);
  assert.equal(good.wallpaperBlur, 24);
  assert.equal(good.wallpaperFit, "contain");
  for (const customImage of [
    { file: "../etc/passwd", uri },
    { file: "wallpaper-1.gif", uri: "file:///x/wallpaper-1.gif" },
    { file: "wallpaper-1.jpg", uri: "https://evil.example/wallpaper-1.jpg" },
    { file: "wallpaper-1.jpg", uri: "file:///x/other.jpg" },
  ]) {
    assert.equal(read({ customImage }).customImage, null, JSON.stringify(customImage));
  }
  const fallback = read({ wallpaperBrightness: "bright", wallpaperFit: "zoom" });
  assert.equal(fallback.wallpaperBrightness, 85);
  assert.equal(fallback.wallpaperFit, "cover");
  assert.equal(read({ wallpaperBrightness: 1 }).wallpaperBrightness, 20);
});

test("the personal-image scene carries the image and its adjustments", () => {
  let state = null;
  const backgrounds = createBackgrounds({
    renderState: (value) => (state = value),
    webGL: { getSnapshot: () => true },
  });
  const image = { uri: "file:///data/wallpaper-1.png", fit: "cover", brightness: 70, blur: 4 };
  backgrounds.bridge.apply("custom-image", 1, undefined, undefined, image);
  assert.equal(state.current.id, "custom-image");
  assert.deepEqual(plain(state.current.image), image);
  backgrounds.bridge.apply("custom-image", 1);
  assert.equal(state.current.image, undefined, "without an image the scene is plain black");
  assert.equal(state.current.base, "#000");
});

test("wallpaper files are recognised by content, addresses by scheme, PINs exactly", () => {
  const { detectImageType, normalizeImageUrl, samePin } = wallpaperFiles;
  assert.equal(detectImageType([0xff, 0xd8, 0xff, 0xe0]), "jpg");
  assert.equal(detectImageType([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), "png");
  assert.equal(detectImageType(Buffer.from("RIFF\0\0\0\0WEBPVP8 ")), null, "WebP is not accepted");
  assert.equal(detectImageType(Buffer.from("GIF89a")), null);
  assert.equal(detectImageType(Buffer.from("<html>")), null);
  assert.equal(normalizeImageUrl("images.example.com/a.jpg"), "https://images.example.com/a.jpg");
  for (const bad of [
    "file:///etc/passwd",
    "javascript:x",
    "ftp://a.b/c",
    "http://user@x.y/z",
    "https://images.example.com@192.168.1.1/",
    "no dot",
    "",
  ]) {
    assert.equal(normalizeImageUrl(bad), null, bad);
  }
  assert.equal(samePin("123456", "123456"), true);
  assert.equal(samePin("123456", "123457"), false);
  assert.equal(samePin("123456", ["123456"]), false);
});

test("privacy: the page CSP is unchanged by personal wallpapers (images load from file://, downloads run in the service)", () => {
  const html = read("launcher/index.html");
  assert.match(html, /connect-src 'self' http:\/\/127\.0\.0\.1:\* http:\/\/localhost:\*"/);
  assert.doesNotMatch(html, /connect-src[^"]*https:/);
  assert.match(read("launcher/src/platform/tizen/createWallpaperPlatform.ts"), /serviceUrl \+ "\/wallpaper\/"/);
});

test("personal image: Reset deletes it and restores the wallpaper chosen before it", () => {
  const settings = createTestSettings();
  settings.update({ background: "forest" });
  const view = createStore({ colourPicker: null, mounted: true, open: true, openedAt: 0 });
  const applied = [];
  const actions = createSettingsActions(
    settings,
    { config, applyBackground: () => applied.push(settings.getSnapshot().background) },
    view,
    (action) => action(),
  );
  const first = { file: "wallpaper-1.jpg", uri: "file:///data/wallpaper-1.jpg" };
  actions.setCustomImage(first);
  actions.setCustomImage({ file: "wallpaper-2.png", uri: "file:///data/wallpaper-2.png" });
  assert.equal(settings.getSnapshot().background, "custom-image");
  assert.equal(settings.getSnapshot().wallpaperPrevious, "forest", "a second image keeps the original wallpaper");
  actions.adjustWallpaper("wallpaperBrightness", -1);
  actions.adjustWallpaper("wallpaperBlur", 1);
  assert.equal(settings.getSnapshot().wallpaperBrightness, 80);
  assert.equal(settings.getSnapshot().wallpaperBlur, 2);
  actions.clearCustomImage();
  assert.equal(settings.getSnapshot().customImage, null);
  assert.equal(settings.getSnapshot().background, "forest");
  assert.deepEqual(applied.slice(-1), ["forest"]);
});

test("regression: opening the personal-image panel never replaces the chosen wallpaper", () => {
  const { followWallpaper, waitForRequest } = wallpaperFiles;
  const picture = { file: "wallpaper-2.jpg", uri: "file:///d/wallpaper-2.jpg" };
  const service = { download: null, errorRequest: null, import: null, received: { ...picture, request: 4 } };
  const apply = (wait, state, saved) => followWallpaper(wait, state, saved).apply;
  assert.equal(apply(null, service, undefined), null, "no import or download started");
  assert.equal(apply(null, service, "wallpaper-1.jpg"), null);
  assert.equal(apply(waitForRequest(null, 4), service, "wallpaper-2.jpg"), null, "same image already saved");
  assert.equal(apply(waitForRequest(null, 4), { ...service, received: null }, undefined), null);
  assert.deepEqual(plain(apply(waitForRequest(null, 4), service, "wallpaper-1.jpg")), picture);
});

test("regression: the watcher follows apps under the IDs this TV reports visibility for", () => {
  const { createHomeWatcherService } = loadTypeScript("launcher/src/services/createHomeWatcherService.ts");
  const requests = [];
  const platform = {
    available: true,
    flushDiagnostics() {},
    isHidden: () => false,
    loadServiceModule: () => () => {},
    notify() {},
    openSamsungHome() {},
    platformVersion: () => 6.5,
    privateKey: () => "1".repeat(32),
    record() {},
    request(path, timeout, done) {
      requests.push(path);
      done({});
      return () => {};
    },
    startAppControl() {},
    startWrtService() {},
    subscribeVisibility: () => () => {},
  };
  const service = createHomeWatcherService({
    appId: "BlankDeck1.Home",
    catalog: { preloadedStoreId: (id) => (id === "9Ur5IzDKqV.TizenYouTube" ? "111299001912" : null) },
    tvStoreIds: config.TV_STORE_IDS,
    now: () => 0,
    platform,
    timers: { setTimeout, clearTimeout },
  });
  for (const id of ["rJeHak5zRg.Spotify", "org.tizen.browser", "9Ur5IzDKqV.TizenYouTube", "new.app"]) {
    service.watch(id);
  }
  const watched = requests
    .filter((path) => path.startsWith("/watch"))
    .map((path) => decodeURIComponent(path.split("id=")[1].split("&")[0]));
  assert.ok(
    requests.every((path) => path.endsWith("k=" + "1".repeat(32))),
    "every request carries the key",
  );
  // Under the Tizen ID, Spotify and YouTube always report visible:false and the browser is unknown (404).
  assert.deepEqual(watched, ["3201606009684", "3202010022079", "111299001912", "new.app"]);
  service.dispose?.();
});

test("regression: opening YouTube keeps the watcher following it when this TV reports its visibility", () => {
  const { createAppsPlatform } = loadTypeScript("launcher/src/platform/tizen/createAppsPlatform.ts");
  const run = (appConfig) => {
    const calls = [];
    const platform = createAppsPlatform({
      AeroTizen: {
        config: appConfig,
        homewatch: {
          watch: (id) => calls.push("watch " + id),
          suspendForExternal: () => calls.push("watcher stands down"),
        },
        tizen: {
          application: {
            launch: (id, ok) => {
              calls.push("launch " + id);
              ok();
            },
            launchAppControl() {},
            getAppsInfo() {},
          },
          systeminfo: { getCapability: () => "6.5" },
        },
        toast() {},
        translate: (key) => key,
      },
    });
    platform.launch({ id: "9Ur5IzDKqV.TizenYouTube", name: "YouTube" }, () => {});
    return calls;
  };
  // Measured on the Q65B (Tizen 6.5): YouTube is visible:true under 111299001912 while on screen.
  assert.deepEqual(run(config), ["watch 9Ur5IzDKqV.TizenYouTube", "launch 9Ur5IzDKqV.TizenYouTube"]);
  // Without a known store ID the upstream behaviour stays: the watcher stands down for YouTube.
  assert.deepEqual(run({ ...config, TV_STORE_IDS: {} }), ["watcher stands down"]);
});

// ---- Hidden apps ----
const { hideAppPatch, showAppPatch } = loadTypeScript("launcher/src/shared/apps/hiddenApps.ts");
const { createHomeController } = loadTypeScript("launcher/src/home/state/createHomeController.ts");

test("hiding an app saves it, takes it out of the dock, and showing it does not dock it again", () => {
  const settings = createTestSettings({ home: ["one", "two"] });
  settings.load();
  settings.update(hideAppPatch(settings.getSnapshot(), "one"));
  assert.deepEqual(plain(settings.getSnapshot().hiddenApps), ["one"]);
  assert.deepEqual(plain(settings.getSnapshot().home), ["two"]);
  settings.update(showAppPatch(settings.getSnapshot(), "one"));
  assert.deepEqual(plain(settings.getSnapshot().hiddenApps), []);
  assert.deepEqual(plain(settings.getSnapshot().home), ["two"]);
});

test("hiding never creates a dock that was not set up yet, and invalid saved values hide nothing", () => {
  const settings = createTestSettings({ home: null });
  settings.load();
  settings.update(hideAppPatch(settings.getSnapshot(), "one"));
  assert.equal(settings.getSnapshot().homeInitialized, false);
  settings.update({ hiddenApps: "one" });
  assert.deepEqual(plain(settings.getSnapshot().hiddenApps), []);
  settings.update({ hiddenApps: ["a", "a", 7, "../x"] });
  assert.deepEqual(plain(settings.getSnapshot().hiddenApps), ["a"]);
});

test("apps, PS5, inputs and web links offer Change icon, which opens Settings › Apps; folders do not", () => {
  const apps = [{ id: "one", name: "one", icon: "" }];
  const settings = createTestSettings({ home: ["one", "__ps5"] });
  settings.load();
  const opened = [];
  const runtime = {
    config,
    apps: { byId: (id) => apps.find((app) => app.id === id) },
    settingsUi: { isOpen: () => true, openAt: (...args) => opened.push(args) },
    hideToast() {},
  };
  const previousDocument = globalThis.document;
  globalThis.document = { hidden: false };
  try {
    const controller = createHomeController(
      {
        runtime,
        settings,
        inventory: createStore({ apps, inputs: [], items: [], ready: true }),
        nodes: new Map(),
        rows: { current: null },
      },
      (action) => action(),
    );
    const open = (id) => controller.state.set({ ...controller.state.getSnapshot(), menu: { id } });
    const actions = () => plain(controller.menuChoices().map((choice) => choice.action));
    for (const entry of ["__ps5", "__in.HDMI.2", "__web.w1"]) {
      open(entry);
      assert.equal(actions().at(-1), "icon", entry);
    }
    for (const other of ["__folder.f1", "not.installed"]) {
      open(other);
      assert.ok(!actions().includes("icon"), other);
    }
    for (const page of ["home", "apps"]) {
      controller.showPage(page);
      open("one");
      assert.equal(actions().at(-1), "icon", page);
    }
    controller.choose(actions().indexOf("icon"));
    assert.deepEqual(plain(opened), [["apps", "one"]]);
    assert.equal(controller.state.getSnapshot().menu, null);
    assert.deepEqual(plain(settings.getSnapshot().home), ["one", "__ps5"], "nothing else changed");
  } finally {
    globalThis.document = previousDocument;
  }
});

test("All apps navigation and its menu skip hidden apps, and focus stays on a listed card", () => {
  const apps = ["one", "two", "three"].map((id) => ({ id, name: id, icon: "" }));
  const settings = createTestSettings({ home: ["two"], homeCardColumns: 8 });
  settings.load();
  // An open Settings screen makes the controller skip DOM focus; selection rules still run.
  const runtime = {
    config,
    apps: { byId: (id) => apps.find((app) => app.id === id) },
    settingsUi: { isOpen: () => true },
    hideToast() {},
  };
  const previousDocument = globalThis.document;
  globalThis.document = { hidden: false };
  try {
    const controller = createHomeController(
      {
        runtime,
        settings,
        inventory: createStore({ apps, inputs: [], items: [], ready: true }),
        nodes: new Map(),
        rows: { current: null },
      },
      (action) => action(),
    );
    const press = (code) => controller.bridge.keydown(code, { preventDefault() {} });
    const selected = () => controller.state.getSnapshot().selected;
    const open = (id) => controller.state.set({ ...controller.state.getSnapshot(), menu: { id } });
    controller.showPage("apps");
    open("two");
    assert.deepEqual(plain(controller.menuChoices().map((choice) => choice.action)), ["remove", "hide"]);
    controller.choose(1);
    assert.deepEqual(plain(settings.getSnapshot().hiddenApps), ["two"]);
    assert.deepEqual(plain(settings.getSnapshot().home), []);
    assert.equal(selected(), "app:three", "the card that took its place");
    press(config.KEY.LEFT);
    assert.equal(selected(), "app:one", "the hidden app is not a stop");
    open("one");
    controller.choose(1);
    assert.equal(selected(), "app:three");
    open("three");
    controller.choose(1);
    assert.equal(selected(), "add-apps", "with everything hidden, focus rests on the store card");
  } finally {
    globalThis.document = previousDocument;
  }
});

const layoutRuntime = (apps) => ({
  config,
  apps: { byId: (id) => apps.find((app) => app.id === id) },
  settingsUi: { isOpen: () => true },
  inputs: { portName: (source) => source.type + source.number },
  hideToast() {},
});

test("the new layouts are saved; Cinema and unknown values fall back to Standard", () => {
  const settings = createTestSettings({ home: ["one"] });
  settings.load();
  for (const homeLayout of ["vertical", "minimal", "standard"]) {
    settings.update({ homeLayout });
    assert.equal(settings.getSnapshot().homeLayout, homeLayout);
  }
  for (const homeLayout of ["cinema", "sideways", 3]) {
    settings.update({ homeLayout });
    assert.equal(settings.getSnapshot().homeLayout, "standard", String(homeLayout));
  }
});

test("each layout moves the way it looks, and a reorder step follows the same lines", () => {
  const ids = ["a", "b", "c", "d"];
  const apps = ids.map((id) => ({ id, name: id, icon: "" }));
  const { KEY } = config;
  const previousDocument = globalThis.document;
  globalThis.document = { hidden: false };
  const start = (patch) => {
    const settings = createTestSettings({ home: ids, homeCardColumns: 3, showInputsRow: true });
    settings.load();
    settings.update(patch);
    const controller = createHomeController(
      {
        runtime: layoutRuntime(apps),
        settings,
        inventory: createStore({ apps, inputs: [{ type: "HDMI", number: 1 }], items: [], ready: true }),
        nodes: new Map(),
        rows: { current: null },
        showMoveInstructions() {},
      },
      (action) => action(),
    );
    controller.bridge.focus();
    controller.select("app:a");
    const press = (...codes) => {
      codes.forEach((code) => {
        controller.bridge.keydown(code, { preventDefault() {} });
      });
      return controller.state.getSnapshot().selected;
    };
    return { controller, settings, press };
  };
  try {
    const column = start({ homeLayout: "vertical", homeAppLayout: "scroll" });
    assert.equal(column.press(KEY.RIGHT), "app:a", "one entry per line");
    assert.equal(column.press(KEY.DOWN), "app:b");
    assert.equal(column.press(KEY.DOWN, KEY.DOWN), "app:d");
    assert.equal(column.press(KEY.DOWN), "dock-add");
    assert.equal(column.press(KEY.DOWN), "input:HDMI:1", "inputs follow the column");
    assert.equal(column.press(KEY.UP), "dock-add");
    column.controller.select("app:a");
    assert.equal(column.press(KEY.UP), "home-tab");
    assert.equal(column.press(KEY.DOWN), "app:a");

    const row = start({ homeLayout: "minimal", homeAppLayout: "grid" });
    assert.equal(row.press(KEY.RIGHT, KEY.RIGHT, KEY.RIGHT), "app:d", "one row whatever the grid setting");
    assert.equal(row.press(KEY.DOWN), "app:d", "nothing below: the inputs row is not shown");
    assert.equal(row.press(KEY.UP), "home-tab");

    const grid = start({ homeLayout: "standard", homeAppLayout: "grid" });
    assert.equal(grid.press(KEY.DOWN), "app:d", "the grid is unchanged");

    for (const [layout, forward, ignored] of [
      ["vertical", KEY.DOWN, KEY.RIGHT],
      ["minimal", KEY.RIGHT, KEY.DOWN],
    ]) {
      const moved = start({ homeLayout: layout });
      moved.controller.state.set({ ...moved.controller.state.getSnapshot(), menu: { id: "a" } });
      moved.controller.choose(0);
      moved.press(ignored);
      assert.deepEqual(plain(moved.controller.state.getSnapshot().draft), ids, layout);
      moved.press(forward, KEY.BACK);
      assert.deepEqual(plain(moved.settings.getSnapshot().home), ["b", "a", "c", "d"], layout);
    }
  } finally {
    globalThis.document = previousDocument;
  }
});

const { DEFAULT_DOCK_LAYOUT } = loadTypeScript("launcher/src/shared/dock/dockLayout.ts");
const { DEFAULT_SETTINGS } = loadTypeScript("launcher/src/services/preferences/defaults.ts");
const dockLayoutOf = (snapshot) => ({
  dockPosition: snapshot.dockPosition,
  dockSpacing: snapshot.dockSpacing,
  dockTransparency: snapshot.dockTransparency,
});

test("the dock look is saved, and missing or invalid saved values give the original look", () => {
  const data = new Map([["aerotizen.settings.v1", JSON.stringify({ home: ["one"] })]]);
  const storage = { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  const open = () => {
    const settings = createTestSettings(DEFAULT_SETTINGS, { storage });
    settings.load();
    return settings;
  };
  const settings = open();
  assert.deepEqual(dockLayoutOf(settings.getSnapshot()), plain(DEFAULT_DOCK_LAYOUT));
  settings.update({ dockSpacing: "wide", dockTransparency: "high", dockPosition: "lower" });
  assert.deepEqual(dockLayoutOf(open().getSnapshot()), {
    dockPosition: "lower",
    dockSpacing: "wide",
    dockTransparency: "high",
  });
  settings.update({ dockSpacing: "huge", dockTransparency: 0.5, dockPosition: null });
  assert.deepEqual(dockLayoutOf(settings.getSnapshot()), plain(DEFAULT_DOCK_LAYOUT));
});

test("resetting the dock look leaves the dock entries, app size and row arrangement alone", () => {
  const settings = createTestSettings(DEFAULT_SETTINGS);
  settings.load();
  settings.update({ home: ["one", "two"], homeCardColumns: 6, homeAppLayout: "grid" });
  let renders = 0;
  const actions = createSettingsActions(settings, { applyCardSize: () => renders++ }, createStore({}), (run) => run());
  actions.setDockSpacing("compact");
  actions.setDockTransparency("medium");
  actions.setDockPosition("lower");
  actions.resetDockLayout();
  const snapshot = settings.getSnapshot();
  assert.deepEqual(dockLayoutOf(snapshot), plain(DEFAULT_DOCK_LAYOUT));
  assert.deepEqual(plain(snapshot.home), ["one", "two"]);
  assert.equal(snapshot.homeCardColumns, 6);
  assert.equal(snapshot.homeAppLayout, "grid");
  assert.ok(renders >= 3, "Home is re-measured after spacing, position and reset");
});

test("the widest wide-spaced grid fits inside the TV safe margins at every card size", () => {
  const css = read("launcher/src/home/components/AppGrid/AppGrid.module.css");
  const base = css.slice(0, css.indexOf('&[data-columns="3"]'));
  const value = (source, name) => Number(source.match(new RegExp(name + ": (\\d+)px"))[1]);
  const wideGap = value(css.slice(css.indexOf('&[data-spacing="wide"] {')), "--app-column-gap");
  const shrink = value(css.slice(css.indexOf('&[data-spacing="wide"][data-scroll="false"]')), "--app-card-shrink");
  const available = 1920 - 2 * 64;
  const sizes = { 3: "very-large", 4: "large", 5: "medium", 6: "small", 7: "very-small", 8: "tiny" };
  for (const [columns, size] of Object.entries(sizes)) {
    const card = value(base, "--app-card-" + size) - (columns > 4 ? shrink : 0);
    assert.ok(columns * card + (columns - 1) * wideGap <= available, columns + " columns");
  }
});

const folderRules = loadTypeScript("launcher/src/shared/dock/folders.ts");
// Fills or empties a folder the way the pure rule does (Settings no longer has a per-folder picker).
const toggleInFolder = (settings, id, entry) => {
  const patch = folderRules.toggleFolderItemPatch(settings.getSnapshot(), id, entry);
  if (patch) {
    settings.update(patch);
  }
};
const { visibleDockEntries } = dock;

test("saved folders: the dock wins, then the earlier folder; names never drop a folder; cards stay one per folder", () => {
  const { normalizeFolders, folderEntryId } = folderRules;
  const saved = [
    { id: "a1", name: " Games\u0007 ", items: ["ps", "one", "two", "__folder.b2", "../x", 7] },
    { id: "b2", name: 42, items: ["two", "three"] },
    { id: "a1", name: "duplicate", items: ["four"] },
    { id: "BAD!", name: "bad id", items: ["five"] },
  ];
  const result = plain(normalizeFolders(saved, ["one", "__folder.zz", folderEntryId("b2")]));
  assert.deepEqual(result.folders, [
    { id: "a1", name: "Games", items: ["ps", "two"] },
    { id: "b2", name: "", items: ["three"] },
  ]);
  assert.deepEqual(result.home, ["one", "__folder.b2", "__folder.a1"], "orphan card removed, missing card added");
  assert.deepEqual(
    plain(normalizeFolders(saved, null)),
    { folders: [], home: null },
    "no folders without a set-up dock",
  );
  assert.equal(folderRules.cleanFolderName("\u202eabc\u2066"), "abc", "bidi controls are removed");
  assert.deepEqual(plain(normalizeFolders("junk", ["one"])), { folders: [], home: ["one"] });
});

test("folders keep every entry in one place: tick moves in, untick returns after the card, delete restores in place", () => {
  const settings = createTestSettings(DEFAULT_SETTINGS);
  settings.load();
  settings.update({ home: ["one", "two", "three"] });
  const actions = createSettingsActions(settings, { config, applyCardSize() {} }, createStore({}), (run) => run());
  const id = actions.addFolder("  Films  ");
  const snap = () => plain(settings.getSnapshot());
  assert.deepEqual(snap().home, ["one", "two", "three", "__folder." + id]);
  toggleInFolder(settings, id, "two");
  toggleInFolder(settings, id, "one");
  assert.deepEqual(snap().home, ["three", "__folder." + id]);
  assert.deepEqual(snap().folders, [{ id, name: "Films", items: ["two", "one"] }]);
  toggleInFolder(settings, id, "two");
  assert.deepEqual(snap().home, ["three", "__folder." + id, "two"], "unticked entry lands after the card");
  actions.toggleApp("one");
  assert.deepEqual(snap().folders[0].items, [], "the dock picker takes an entry out of its folder");
  toggleInFolder(settings, id, "three");
  actions.renameFolder(id, "TV");
  actions.deleteFolder(id);
  assert.deepEqual(snap().home, ["three", "two"], "contents return where the folder card was");
  assert.deepEqual(snap().folders, []);
});

test("hiding an app or removing a web link also takes it out of its folder", () => {
  const settings = createTestSettings(DEFAULT_SETTINGS);
  settings.load();
  const actions = createSettingsActions(settings, { config, applyCardSize() {} }, createStore({}), (run) => run());
  settings.update({ home: ["x"] });
  assert.equal(actions.addWebLink("Rai", "rai.it"), true);
  const link = settings.getSnapshot().webLinks[0];
  const id = actions.addFolder("F");
  toggleInFolder(settings, id, "x");
  toggleInFolder(settings, id, dock.webLinkEntryId(config, link));
  actions.removeWebLink(link.id);
  assert.deepEqual(plain(settings.getSnapshot().folders[0].items), ["x"]);
  settings.update(hideAppPatch(settings.getSnapshot(), "x"));
  assert.deepEqual(plain(settings.getSnapshot().folders[0].items), []);
  assert.deepEqual(plain(settings.getSnapshot().hiddenApps), ["x"]);
});

test("old saved settings without folders load unchanged, and a folder is never created before the dock exists", () => {
  const settings = createTestSettings(DEFAULT_SETTINGS);
  settings.update({ home: ["one", "__ps5"] });
  assert.deepEqual(plain(settings.getSnapshot().home), ["one", "__ps5"]);
  assert.deepEqual(plain(settings.getSnapshot().folders), []);
  const fresh = createTestSettings(DEFAULT_SETTINGS);
  fresh.load();
  const actions = createSettingsActions(fresh, { config, applyCardSize() {} }, createStore({}), (run) => run());
  assert.equal(actions.addFolder("F"), null);
});

test("the shared dock filter hides missing folders, deleted links, hidden and missing apps", () => {
  const state = { folders: [{ id: "f1", name: "", items: [] }], hiddenApps: ["h"], webLinks: [] };
  const entries = ["a", "h", "gone", "__folder.f1", "__folder.zz", "__web.zz", "__ps5"];
  assert.deepEqual(plain(visibleDockEntries(config, entries, state, (id) => id !== "gone")), [
    "a",
    "__folder.f1",
    "__ps5",
  ]);
});

test("a folder is one dock stop; OK opens it, leaving Home or blur closes it; Remove on its card deletes it", () => {
  const apps = ["one", "two", "three"].map((id) => ({ id, name: id, icon: "" }));
  const settings = createTestSettings({ home: ["one"] });
  settings.load();
  const actions = createSettingsActions(settings, { config, applyCardSize() {} }, createStore({}), (run) => run());
  const id = actions.addFolder("F");
  toggleInFolder(settings, id, "two");
  toggleInFolder(settings, id, "three");
  const launched = [];
  const runtime = {
    config,
    apps: { byId: (app) => apps.find((item) => item.id === app), launch: (app) => launched.push(app.id) },
    settingsUi: { isOpen: () => true },
    hideToast() {},
    toast() {},
  };
  const previousDocument = globalThis.document;
  globalThis.document = { hidden: false };
  try {
    const controller = createHomeController(
      {
        runtime,
        settings,
        inventory: createStore({ apps, inputs: [], items: [], ready: true }),
        nodes: new Map(),
        rows: { current: null },
      },
      (action) => action(),
    );
    const state = () => controller.state.getSnapshot();
    controller.bridge.focus();
    const card = "__folder." + id;
    assert.deepEqual(plain(controller.bridge.focus() ?? null), null);
    controller.activate("app:" + card);
    assert.deepEqual(plain(state().folder), { id }, "OK on the card opens the folder");
    assert.deepEqual(launched, [], "nothing launches and no input lookup runs");
    controller.launchEntry("two");
    assert.deepEqual(launched, ["two"]);
    controller.bridge.blur();
    assert.equal(state().folder, null, "blur closes the folder");
    controller.activate("app:" + card);
    controller.showPage("apps");
    assert.equal(state().folder, null, "leaving Home closes the folder");
    controller.state.set({ ...state(), menu: { id: "two" } });
    assert.deepEqual(
      plain(controller.menuChoices().map((choice) => choice.action)),
      ["remove", "hide"],
      "in a folder = on Home",
    );
    controller.choose(0);
    assert.deepEqual(
      plain(settings.getSnapshot().folders[0].items),
      ["three"],
      "All apps remove takes it out of the folder",
    );
    controller.showPage("home");
    controller.state.set({ ...state(), menu: { id: card } });
    controller.choose(2);
    assert.deepEqual(
      plain(settings.getSnapshot().home),
      ["one", "three"],
      "Remove on the card deletes the folder, contents stay",
    );
    assert.deepEqual(plain(settings.getSnapshot().folders), []);
  } finally {
    globalThis.document = previousDocument;
  }
});

test("the Spotify dock update counts an app in a folder as already on Home", () => {
  const folders = [{ id: "f", name: "", items: [config.SPOTIFY_APP_ID] }];
  const home = ["__ps5", "__folder.f"];
  assert.deepEqual(dock.migrateDock(config, home, [config.SPOTIFY_APP_ID], 0, folders), home);
});

test("entries inside a folder are not dock stops, and a deleted folder closes while open", () => {
  const apps = ["one", "two"].map((id) => ({ id, name: id, icon: "" }));
  const settings = createTestSettings({ home: ["one"] });
  settings.load();
  const actions = createSettingsActions(settings, { config, applyCardSize() {} }, createStore({}), (run) => run());
  const id = actions.addFolder("F");
  toggleInFolder(settings, id, "two");
  let settingsOpen = false;
  const runtime = {
    config,
    apps: { byId: (app) => apps.find((item) => item.id === app) },
    settingsUi: { isOpen: () => settingsOpen },
    hideToast() {},
  };
  const previousDocument = globalThis.document;
  globalThis.document = { hidden: false, documentElement: { dir: "ltr" } };
  try {
    const controller = createHomeController(
      {
        runtime,
        settings,
        inventory: createStore({ apps, inputs: [], items: [], ready: true }),
        nodes: new Map(),
        rows: { current: null },
      },
      (action) => action(),
    );
    const state = () => controller.state.getSnapshot();
    const press = (code) => controller.bridge.keydown(code, { preventDefault() {} });
    controller.select("app:one");
    press(config.KEY.RIGHT);
    assert.equal(state().selected, "app:__folder." + id);
    press(config.KEY.RIGHT);
    assert.equal(state().selected, dock.DOCK_ADD_KEY, "the folder's entry is not a stop on the dock");
    controller.activate("app:__folder." + id);
    settingsOpen = true;
    actions.deleteFolder(id);
    settingsOpen = false;
    controller.bridge.focus();
    assert.equal(state().folder, null, "the open folder closes once it is gone");
    assert.deepEqual(plain(settings.getSnapshot().home), ["one", "two"]);
  } finally {
    globalThis.document = previousDocument;
  }
});

test("Move to folder: an entry joins a folder or a new one in its place; a folder entry moves out after the card", () => {
  const { moveToFolderPatch, newFolderPatch, nextFolderName } = folderRules;
  const state = {
    home: ["a", "__folder.f1", "b", "c"],
    folders: [{ id: "f1", name: "Folder 1", items: ["x"] }],
  };
  assert.deepEqual(plain(moveToFolderPatch(state, "b", "f1")), {
    home: ["a", "__folder.f1", "c"],
    folders: [{ id: "f1", name: "Folder 1", items: ["x", "b"] }],
  });
  assert.equal(moveToFolderPatch(state, "x", "f1"), null, "already in that folder");
  assert.equal(moveToFolderPatch(state, "__folder.f1", "f1"), null, "no folder in a folder");
  const full = { ...state, folders: [{ id: "f1", name: "", items: Array.from({ length: 50 }, (_, i) => "i" + i) }] };
  assert.equal(moveToFolderPatch(full, "b", "f1"), null, "a full folder takes nothing");
  assert.deepEqual(plain(newFolderPatch(state, "b", { id: "n2", name: "Folder 2" })).home, [
    "a",
    "__folder.f1",
    "__folder.n2",
    "c",
  ]);
  assert.deepEqual(
    plain(newFolderPatch(state, "x", { id: "n2", name: "New" })),
    {
      folders: [
        { id: "f1", name: "Folder 1", items: [] },
        { id: "n2", name: "New", items: ["x"] },
      ],
      home: ["a", "__folder.f1", "__folder.n2", "b", "c"],
    },
    "from a folder, the new card follows that folder's card",
  );
  assert.deepEqual(plain(newFolderPatch(state, "a", { id: "n2", name: "" })).home[0], "__folder.n2");
  const many = { home: [], folders: Array.from({ length: 20 }, (_, i) => ({ id: "f" + i, name: "", items: [] })) };
  assert.equal(newFolderPatch(many, "a", { id: "zz", name: "" }), null, "no folder past the limit");
  assert.equal(
    nextFolderName(state.folders, (n) => "Folder " + n),
    "Folder 2",
  );
  const named = (...names) => names.map((name, index) => ({ id: "n" + index, name, items: [] }));
  const folderName = (n) => "Folder " + n;
  assert.equal(nextFolderName(named("Folder 2"), folderName), "Folder 1", "the first free number");
  assert.equal(nextFolderName(named("Folder 1", "Folder 2"), folderName), "Folder 3", "taken names are skipped");
});

test("the dock long-press menu moves entries into folders, and the folder menu moves them out or away", () => {
  const apps = ["one", "two", "three"].map((id) => ({ id, name: id, icon: "" }));
  const settings = createTestSettings({ home: ["one", "two", "three"] });
  settings.load();
  const actions = createSettingsActions(settings, { config, applyCardSize() {} }, createStore({}), (run) => run());
  const id = actions.addFolder("Games");
  const runtime = {
    config,
    apps: { byId: (app) => apps.find((item) => item.id === app), launch() {} },
    settingsUi: { isOpen: () => false },
    hideToast() {},
    toast() {},
    translate: (key, values) => (key === "folders.numbered" ? "Folder " + values.number : key),
  };
  const previousDocument = globalThis.document;
  globalThis.document = { hidden: false, documentElement: { dir: "ltr" } };
  try {
    const controller = createHomeController(
      {
        runtime,
        settings,
        inventory: createStore({ apps, inputs: [], items: [], ready: true }),
        nodes: new Map(),
        rows: { current: null },
      },
      (action) => action(),
    );
    const state = () => controller.state.getSnapshot();
    const snap = () => plain(settings.getSnapshot());
    const choices = () => plain(controller.menuChoices().map((choice) => choice.folder?.name || choice.action));
    controller.bridge.focus();
    controller.state.set({ ...state(), menu: { id: "two" } });
    assert.deepEqual(choices(), ["move", "toFolder", "remove"]);
    controller.choose(1);
    assert.deepEqual(plain(state().menu), { id: "two", pick: true }, "the menu now lists folders");
    assert.deepEqual(choices(), ["newFolder", "Games"]);
    controller.choose(1);
    assert.deepEqual(snap().home, ["one", "three", "__folder." + id]);
    assert.deepEqual(snap().folders[0].items, ["two"]);
    assert.equal(state().selected, "app:__folder." + id, "focus follows to the folder card");
    assert.equal(state().menu, null);
    controller.state.set({ ...state(), menu: { id: "three", pick: true } });
    controller.choose(0);
    const created = snap().folders[1];
    assert.deepEqual(created.items, ["three"]);
    assert.equal(created.name, "Folder 1", "a new folder gets the first free number");
    assert.deepEqual(snap().home, ["one", "__folder." + created.id, "__folder." + id], "in the entry's place");
    controller.state.set({ ...state(), menu: { id: "__folder." + id } });
    assert.deepEqual(choices(), ["move", "rename", "remove"], "a folder card cannot go into a folder");

    controller.select("app:__folder." + id);
    controller.activate("app:__folder." + id);
    controller.openFolderEntryMenu("nothing-here");
    assert.equal(state().menu, null, "only an entry of the open folder gets a menu");
    controller.openFolderEntryMenu("two");
    assert.deepEqual(plain(state().menu), { id: "two", folder: id });
    assert.deepEqual(choices(), ["outOfFolder", "toFolder", "remove"]);
    controller.bridge.focus();
    assert.deepEqual(plain(state().menu), { id: "two", folder: id }, "the folder menu survives a refresh");
    controller.choose(1);
    assert.deepEqual(choices(), ["newFolder", "Folder 1"], "its own folder is not a target");
    controller.dismiss();
    controller.openFolderEntryMenu("two");
    controller.choose(0);
    assert.deepEqual(snap().home, ["one", "__folder." + created.id, "__folder." + id, "two"], "out, after the card");
    assert.deepEqual(plain(state().folder), { id }, "the folder stays open");
    assert.equal(state().selected, "app:__folder." + id, "the dock focus stays on the card");
    toggleInFolder(settings, id, "one");
    controller.openFolderEntryMenu("one");
    controller.choose(2);
    assert.deepEqual(snap().folders.find((folder) => folder.id === id).items, [], "Remove takes it off Home");
    assert.equal(state().selected, "app:__folder." + id);
    controller.openFolderEntryMenu("one");
    assert.equal(state().menu, null);
    controller.state.set({ ...state(), menu: { id: "one", folder: id } });
    controller.choose(0);
    assert.deepEqual(
      snap().folders.find((folder) => folder.id === id).items,
      [],
      "Move out of folder never puts back an entry that already left",
    );
  } finally {
    globalThis.document = previousDocument;
  }
});

test("Rename on a folder card opens the rename box; saving cleans the name, cancel keeps it, leaving Home closes it", () => {
  const apps = [{ id: "one", name: "one", icon: "" }];
  const settings = createTestSettings({ home: ["one"] });
  settings.load();
  const actions = createSettingsActions(settings, { config, applyCardSize() {} }, createStore({}), (run) => run());
  const id = actions.addFolder("Old");
  const runtime = {
    config,
    apps: { byId: (app) => apps.find((item) => item.id === app) },
    settingsUi: { isOpen: () => false },
    hideToast() {},
  };
  const previousDocument = globalThis.document;
  globalThis.document = { hidden: false, documentElement: { dir: "ltr" } };
  try {
    const controller = createHomeController(
      {
        runtime,
        settings,
        inventory: createStore({ apps, inputs: [], items: [], ready: true }),
        nodes: new Map(),
        rows: { current: null },
      },
      (action) => action(),
    );
    const state = () => controller.state.getSnapshot();
    const name = () => settings.getSnapshot().folders[0].name;
    controller.bridge.focus();
    controller.state.set({ ...state(), menu: { id: "__folder." + id } });
    controller.choose(1);
    assert.deepEqual(plain(state().rename), { id }, "Rename opens the box for that folder");
    assert.equal(state().menu, null);
    controller.renameFolder("  Films\u0007  ");
    assert.equal(name(), "Films", "the name is trimmed and cleaned");
    assert.equal(state().rename, null);
    controller.state.set({ ...state(), rename: { id } });
    controller.closeRename();
    assert.equal(name(), "Films", "cancel keeps the name");
    controller.renameFolder("Ignored");
    assert.equal(name(), "Films", "nothing is saved once the box is closed");
    controller.state.set({ ...state(), rename: { id } });
    controller.showPage("apps");
    assert.equal(state().rename, null, "leaving Home closes the box");
    controller.showPage("home");
    controller.state.set({ ...state(), rename: { id } });
    actions.deleteFolder(id);
    controller.bridge.focus();
    assert.equal(state().rename, null, "a deleted folder closes the box");
  } finally {
    globalThis.document = previousDocument;
  }
});

test("reorder inside a folder: Move needs two shown entries, keeps unshown ones, and ends when the folder is left", () => {
  const { reorderFolderPatch } = folderRules;
  const saved = { folders: [{ id: "f1", name: "G", items: ["a", "gone", "b", "c"] }] };
  const order = (entry, target) => plain(reorderFolderPatch(saved, "f1", entry, target)).folders[0].items;
  assert.deepEqual(order("a", "b"), ["gone", "b", "a", "c"], "forward: after the target");
  assert.deepEqual(order("c", "a"), ["c", "a", "gone", "b"], "backward: before the target");
  assert.equal(reorderFolderPatch(saved, "f1", "a", "a"), null);
  assert.equal(reorderFolderPatch(saved, "f1", "a", "zz"), null);
  assert.equal(reorderFolderPatch(saved, "f2", "a", "b"), null);

  const apps = ["one", "two", "three"].map((id) => ({ id, name: id, icon: "" }));
  const settings = createTestSettings({ home: ["one", "two", "three"] });
  settings.load();
  const actions = createSettingsActions(settings, { config, applyCardSize() {} }, createStore({}), (run) => run());
  const id = actions.addFolder("Games");
  ["one", "two", "three"].forEach((app) => toggleInFolder(settings, id, app));
  const inventory = createStore({ apps, inputs: [], items: [], ready: true });
  let toasts = 0;
  const runtime = {
    config,
    apps: { byId: (app) => inventory.getSnapshot().apps.find((item) => item.id === app), launch() {} },
    settingsUi: { isOpen: () => false },
    hideToast() {},
    toast() {},
    translate: (key) => key,
  };
  const previousDocument = globalThis.document;
  globalThis.document = { hidden: false, documentElement: { dir: "ltr" } };
  try {
    const controller = createHomeController(
      { runtime, settings, inventory, nodes: new Map(), rows: { current: null }, showMoveInstructions: () => toasts++ },
      (action) => action(),
    );
    const state = () => controller.state.getSnapshot();
    const items = () => plain(settings.getSnapshot().folders[0].items);
    const startMove = (entry) => {
      controller.openFolderEntryMenu(entry);
      assert.equal(controller.menuChoices()[0].action, "move");
      controller.choose(0);
    };
    controller.bridge.focus();
    controller.activate("app:__folder." + id);
    startMove("one");
    assert.equal(state().folderMoving, "one");
    assert.equal(state().menu, null);
    assert.equal(state().moving, null, "the dock move mode is not used");
    assert.equal(toasts, 0, "the toast would be hidden behind the folder");
    controller.moveFolderItem("three");
    assert.deepEqual(items(), ["two", "three", "one"], "each step is saved");
    controller.endFolderMove();
    assert.equal(state().folderMoving, null);
    controller.moveFolderItem("two");
    assert.deepEqual(items(), ["two", "three", "one"], "nothing moves outside move mode");

    startMove("two");
    settings.update({ hiddenApps: ["two"] });
    const saved = items();
    controller.moveFolderItem("three");
    assert.deepEqual(items(), saved, "an entry that is no longer shown is not moved");
    assert.equal(state().folderMoving, null);
    settings.update({ hiddenApps: [] });
    controller.bridge.focus();

    startMove("two");
    controller.closeFolder();
    assert.equal(state().folderMoving, null, "closing the folder ends the move");
    controller.activate("app:__folder." + id);
    startMove("two");
    controller.bridge.blur();
    assert.equal(state().folderMoving, null, "leaving the launcher ends the move");
    controller.bridge.focus();
    controller.activate("app:__folder." + id);
    startMove("two");
    inventory.set({ ...inventory.getSnapshot(), apps: apps.filter((app) => app.id !== "two") });
    controller.bridge.focus();
    assert.equal(state().folderMoving, null, "an entry that disappears ends the move");

    inventory.set({ ...inventory.getSnapshot(), apps: [apps[0]] });
    controller.openFolderEntryMenu("one");
    assert.ok(!controller.menuChoices().some((choice) => choice.action === "move"), "nothing to trade places with");
  } finally {
    globalThis.document = previousDocument;
  }
});

test("app search: All apps shows only matches, the remote only reaches them, and leaving drops the search", () => {
  const names = {
    n: "Netflix",
    y: "YouTube",
    t: "Tube Kids - Videos",
    c: "Café TV",
    m: "Mubi - Cinema",
    a: "ت\u064eطبيق",
  };
  const apps = Object.entries(names).map(([id, name]) => ({ id, name, icon: "" }));
  const settings = createTestSettings({ home: ["n"] });
  settings.load();
  settings.update({ hiddenApps: ["t"] });
  let opened = 0;
  const runtime = {
    config,
    apps: { byId: (app) => apps.find((item) => item.id === app), launch() {}, openStore: () => opened++ },
    settingsUi: { isOpen: () => false },
    hideToast() {},
    toast() {},
    translate: (key) => key,
  };
  const previousDocument = globalThis.document;
  globalThis.document = { hidden: false, documentElement: { dir: "ltr" } };
  try {
    const controller = createHomeController(
      {
        runtime,
        settings,
        inventory: createStore({ apps, inputs: [], items: [], ready: true }),
        nodes: new Map(),
        rows: { current: null },
      },
      (action) => action(),
    );
    const state = () => controller.state.getSnapshot();
    const press = (code) => {
      controller.bridge.keydown(code, { preventDefault() {} });
      controller.bridge.keyup(code);
    };
    const search = (text) => {
      controller.activate("app-search");
      assert.equal(state().searching, true);
      controller.applySearch(text);
    };
    controller.bridge.focus();
    controller.showPage("apps");
    controller.select("add-apps");
    press(config.KEY.RIGHT);
    assert.equal(state().selected, "app-search", "the Search tile follows the store tile");

    search("  TUBE ");
    assert.equal(state().query, "TUBE");
    assert.equal(state().searching, false);
    assert.equal(state().selected, "app:y", "focus on the first match; the hidden match stays out");
    press(config.KEY.RIGHT);
    assert.equal(state().selected, "app:y", "nothing else is reachable");
    press(config.KEY.LEFT);
    assert.equal(state().selected, "app-search");

    search("cafe");
    assert.equal(state().selected, "app:c", "accents are ignored");
    search("تطبيق");
    assert.equal(state().selected, "app:a", "Arabic vowel marks are ignored");
    search("cinema");
    assert.equal(state().selected, "app-search", "the description after a visible app's name is not searched");
    search("mubi");
    controller.state.set({ ...state(), menu: { id: "m" } });
    controller.choose(1);
    assert.equal(state().selected, "app-search", "hiding the last result keeps the focus on Search");
    settings.update({ hiddenApps: ["t"] });
    search("videos");

    controller.activate("app-search");
    controller.closeSearch();
    assert.equal(state().query, "videos", "cancel keeps the search in effect");
    controller.applySearch("net");
    assert.equal(state().query, "videos", "nothing applies once the box is closed");

    press(config.KEY.BACK);
    assert.equal(state().query, "", "Back first returns the full list");
    assert.equal(state().page, "apps");
    assert.equal(state().selected, "app-search");
    press(config.KEY.RIGHT);
    assert.equal(state().selected, "app:n");
    press(config.KEY.BACK);
    assert.equal(state().page, "home", "then Back leaves All apps");

    controller.showPage("apps");
    search("net");
    controller.showPage("home");
    assert.equal(state().query, "");
    controller.showPage("apps");
    search("net");
    controller.activate("app-search");
    controller.bridge.blur();
    assert.deepEqual([state().query, state().searching], ["", false], "leaving the launcher drops it");

    controller.bridge.focus();
    search("   ");
    assert.equal(state().query, "", "a blank search shows everything");
    assert.equal(state().selected, "app-search");
    assert.ok(!JSON.stringify(settings.getSnapshot()).includes("query"), "the search is not saved");
    assert.equal(opened, 0);
  } finally {
    globalThis.document = previousDocument;
  }
});

test("one app identity everywhere, with the earlier one still hidden from the app lists", () => {
  const manifest = read("launcher/config.xml");
  const { launcherConfig } = loadTypeScript("launcher/src/launcherConfig.ts");
  const { LAUNCHER_APP_ID } = loadTypeScript("launcher/src/service/protocol.ts");
  const schema = JSON.parse(read("launcher/src/diagnostics/privacySchema.json"));
  assert.match(manifest, /<name>BlankDeck<\/name>/);
  assert.match(manifest, /<tizen:application id="BlankDeck1\.Home" package="BlankDeck1"/);
  assert.match(manifest, /<tizen:service id="BlankDeck1\.Watcher"/);
  assert.equal(launcherConfig.APP_ID, "BlankDeck1.Home");
  assert.equal(launcherConfig.SERVICE_ID, "BlankDeck1.Watcher");
  assert.equal(LAUNCHER_APP_ID, launcherConfig.APP_ID);
  assert.ok(schema.app_ids.includes(launcherConfig.APP_ID));
  for (const id of ["BlankDeck1.Home", "DclHome001.Home"]) {
    assert.match(id, launcherConfig.HIDDEN_APPS);
  }
});
