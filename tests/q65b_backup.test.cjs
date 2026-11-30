// Q65B fork: settings backup files, restore and reset.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadTypeScript } = require("./helpers/load_typescript.cjs");
const { createSettingsService } = loadTypeScript("launcher/src/services/createSettingsService.ts");
const { createBackup, readBackup } = loadTypeScript("launcher/src/shared/backup/backupFormat.ts");
const { createSettingsActions } = loadTypeScript("launcher/src/settings/state/createSettingsActions.ts");

const KEY = "aerotizen.settings.v1";
const settingsService = (initial = {}) => {
  const data = new Map(Object.entries(initial));
  const writes = [];
  const service = createSettingsService({
    storageKey: KEY,
    locale: { timeFormat: () => "24", tempUnit: () => "C" },
    speedRange: { MIN: 0.25, MAX: 3 },
    storage: {
      getItem: (key) => data.get(key) ?? null,
      setItem(key, value) {
        writes.push(key);
        data.set(key, value);
      },
    },
  });
  service.load();
  return { service, data, writes };
};
const OWNER = {
  home: ["org.tizen.netflix", "__folder.abc", "__web.w1"],
  folders: [{ id: "abc", name: "Video \u{1F3AC}", items: ["org.tizen.youtube"] }],
  webLinks: [{ id: "w1", name: "Site", url: "https://example.org/a?b=1" }],
  hiddenApps: ["org.tizen.hidden"],
  inputNames: { HDMI2: "Console" },
  hdmiKeepVisible: { HDMI1: true },
  theme: "mint",
  dockSpacing: "wide",
};
const PICTURE = { file: "wallpaper-1.jpg", uri: "file:///opt/data/wallpaper-1.jpg" };
const backupOf = (values) => {
  const source = settingsService();
  source.service.update(values);
  return createBackup(source.service.getSnapshot(), "3.13.0", new Date(0));
};
const edited = (text, change) => {
  const file = JSON.parse(text);
  change(file);
  return JSON.stringify(file);
};

test("a backup restores the same settings and leaves out this TV's picture path and the location", () => {
  const source = settingsService();
  source.service.update({
    ...OWNER,
    customImage: PICTURE,
    weatherLocation: { name: "Town", latitude: 1, longitude: 2 },
  });
  const text = createBackup(source.service.getSnapshot(), "3.13.0", new Date(0));
  assert.doesNotMatch(text, /wallpaper-1|Town|homeInitialized/);

  const target = settingsService();
  const result = readBackup("﻿" + text, target.service.getSnapshot(), target.service.normalize);
  assert.equal(result.ok, true);
  assert.deepEqual(result.summary, { dock: 3, folders: 1, links: 1, hidden: 1 });
  target.service.update(result.settings);
  for (const [name, value] of Object.entries(OWNER)) {
    assert.deepEqual(JSON.parse(JSON.stringify(target.service.getSnapshot()[name])), value, name);
  }
});

test("a file that is damaged, foreign, newer or partly invalid is refused as a whole", () => {
  const text = backupOf(OWNER);
  const target = settingsService();
  const read = (value) => readBackup(value, target.service.getSnapshot(), target.service.normalize);
  const cases = {
    malformed: ["", "{", text.slice(0, -2)],
    foreign: ["[]", "null", '{"settings":{}}', edited(text, (file) => (file.format = "other"))],
    version: [edited(text, (file) => (file.version = 2))],
    unsupported: [
      edited(text, (file) => (file.settings.customIcons = [])),
      edited(text, (file) => (file.settings.customImage = PICTURE)),
      text.replace('"settings":{', '"settings":{"__proto__":{"a":1},'),
    ],
    invalid: [
      edited(text, (file) => (file.settings = [])),
      edited(text, (file) => delete file.settings.home),
      edited(text, (file) => delete file.settings.folders),
      edited(text, (file) => delete file.settings.webLinks),
      edited(text, (file) => (file.settings.theme = "neon")),
      edited(text, (file) => (file.settings.home = "all")),
      edited(text, (file) => file.settings.home.push("org.tizen.netflix")),
      edited(text, (file) => (file.settings.webLinks[0].url = "javascript:alert(1)")),
      edited(text, (file) => (file.settings.webLinks[0].extra = true)),
      edited(text, (file) => (file.settings.inputNames.HDMI3 = 3)),
      edited(text, (file) => (file.settings.wallpaperBlur = 999)),
      edited(text, (file) => (file.settings.showWeather = true)),
    ],
    size: [edited(text, (file) => (file.created = "\u00e9".repeat(140 * 1024)))],
  };
  const before = target.data.get(KEY);
  for (const [problem, files] of Object.entries(cases)) {
    files.forEach((file, index) => assert.deepEqual(read(file), { ok: false, problem }, problem + " " + index));
  }
  assert.equal(target.data.get(KEY), before, "reading writes nothing");
});

test("a restore keeps this TV's picture, or falls back to another background when there is none", () => {
  const text = backupOf({ customImage: PICTURE, background: "custom-image", wallpaperPrevious: "snow" });
  const without = settingsService();
  const plain = readBackup(text, without.service.getSnapshot(), without.service.normalize);
  assert.deepEqual(
    [plain.settings.background, plain.settings.wallpaperPrevious, plain.settings.customImage],
    ["snow", "", null],
  );
  const withPicture = settingsService();
  withPicture.service.update({ customImage: PICTURE });
  const kept = readBackup(text, withPicture.service.getSnapshot(), withPicture.service.normalize);
  assert.deepEqual([kept.settings.background, kept.settings.customImage], ["custom-image", PICTURE]);
});

test("unreadable saved settings are copied before anything is written over them", () => {
  for (const raw of ['{"home":["a"', "[1]", '"text"', "null"]) {
    const h = settingsService({ [KEY]: raw });
    assert.equal(h.data.get(KEY + ".unreadable"), raw);
    assert.deepEqual(h.writes, [KEY + ".unreadable", KEY], "the copy comes first");
  }
  assert.equal(settingsService({ [KEY]: '{"theme":"mint"}' }).data.has(KEY + ".unreadable"), false);
});

test("load writes nothing when saved settings cannot be read or their copy cannot be stored", () => {
  for (const failing of ["read", "copy"]) {
    const writes = [];
    const service = createSettingsService({
      storageKey: KEY,
      locale: { timeFormat: () => "24", tempUnit: () => "C" },
      speedRange: { MIN: 0.25, MAX: 3 },
      storage: {
        getItem() {
          if (failing === "read") throw new Error("blocked");
          return "{";
        },
        setItem(key) {
          if (key.endsWith(".unreadable")) throw new Error("full");
          writes.push(key);
        },
      },
    });
    service.load();
    assert.equal(service.getSnapshot().theme, "glass", failing);
    // Start-up saves the default dock right after loading; that must not replace what is stored either.
    service.update({ home: ["default.app"] });
    assert.deepEqual(service.getSnapshot().home, ["default.app"], failing);
    assert.deepEqual(writes, [], failing);
  }
});

test("reset returns every setting to its default with the default dock and deletes the pictures", () => {
  const h = settingsService();
  h.service.update({ ...OWNER, customImage: PICTURE, background: "custom-image", dockRevision: 0 });
  const calls = [];
  const applied = [];
  let reply = null;
  const actions = createSettingsActions(
    h.service,
    {
      wallpaper: {
        call: (action, params, done) => {
          calls.push(action);
          done(reply);
        },
        removeFiles: () => calls.push("removeFiles"),
        removeIcons: () => calls.push("removeIcons"),
      },
      defaultHome: () => ["default.app"],
      applyBackground: () => applied.push("background"),
      applyClock: () => applied.push("clock"),
      applySpeed: () => applied.push("speed"),
      applyCardSize: () => applied.push("cards"),
    },
    {},
    (action) => action(),
  );
  h.writes.length = 0;
  actions.resetLauncher();
  const fresh = settingsService();
  assert.deepEqual(
    { ...h.service.getSnapshot(), home: [], dockRevision: 0, homeInitialized: false },
    { ...fresh.service.getSnapshot() },
  );
  assert.deepEqual(h.service.getSnapshot().home, ["default.app"]);
  assert.deepEqual(h.writes, [KEY], "one write");
  assert.deepEqual(
    calls,
    ["delete", "removeFiles", "removeIcons"],
    "without the service the files are deleted directly; no icon is kept",
  );
  assert.deepEqual(applied, ["background", "clock", "speed", "cards"]);
  calls.length = 0;
  reply = {};
  actions.resetLauncher();
  assert.deepEqual(calls, ["delete", "removeIcons"]);
});

test("names cut at their limit stay the same when validated again, and a broken character is only refused", () => {
  const h = settingsService();
  const name = "a".repeat(23) + " bcdefgh";
  const stored = h.service.normalize({
    home: [],
    folders: [{ id: "abc", name: "a".repeat(29) + " tail", items: [] }],
    webLinks: [{ id: "w1", name, url: "https://example.org" }],
  });
  assert.deepEqual(h.service.normalize(stored), stored);
  const broken = readBackup("\ud800", h.service.getSnapshot(), h.service.normalize);
  assert.deepEqual(broken, { ok: false, problem: "malformed" });
});

// The fixture was written by the 3.15.2 code (fork be547fb) from made-up data. Moving to a later launcher depends
// on it staying readable, with nothing changed or dropped.
test("a backup written by 3.15.2 restores completely", () => {
  const text = require("node:fs").readFileSync(
    require("node:path").join(__dirname, "fixtures/backup-from-3.15.2.json"),
    "utf8",
  );
  const target = settingsService().service;
  const result = readBackup(text, target.getSnapshot(), target.normalize);
  assert.equal(result.ok, true, result.problem);
  const saved = JSON.parse(text);
  assert.equal(saved.launcher, "3.15.2");
  for (const [name, value] of Object.entries(saved.settings)) {
    assert.deepEqual(JSON.parse(JSON.stringify(result.settings[name])), value, name);
  }
  assert.deepEqual(result.summary, { dock: 4, folders: 1, links: 1, hidden: 1 });
});

// A backup is a few kilobytes, so a large dictionary can only come from a damaged or foreign file. Reading it must
// stay linear: the same file took tens of seconds when each entry copied the dictionary built so far.
test("a backup with a very large name list is read quickly and unchanged", () => {
  const target = settingsService().service;
  const names = {};
  const visible = {};
  for (let index = 0; index < 6000; index++) {
    names["input" + index] = "n" + index;
    visible["port" + index] = index % 2 === 0;
  }
  const file = JSON.parse(createBackup(target.getSnapshot(), "3.19.1", new Date(0)));
  file.settings.inputNames = names;
  file.settings.hdmiKeepVisible = visible;
  const text = JSON.stringify(file);
  assert.ok(text.length < 256 * 1024, "the file is within the size limit");
  const started = Date.now();
  const result = readBackup(text, target.getSnapshot(), target.normalize);
  const elapsed = Date.now() - started;
  assert.equal(result.ok, true, result.problem);
  assert.equal(Object.keys(result.settings.inputNames).length, 6000);
  assert.equal(Object.keys(result.settings.hdmiKeepVisible).length, 6000);
  assert.ok(elapsed < 2000, "read took " + elapsed + " ms");
});

test("a dictionary key named like an object property stays an ordinary entry", () => {
  const target = settingsService().service;
  const file = JSON.parse(createBackup(target.getSnapshot(), "3.19.1", new Date(0)));
  file.settings.inputNames = JSON.parse('{"__proto__":"a","constructor":"b","toString":"c"}');
  const result = readBackup(JSON.stringify(file), target.getSnapshot(), target.normalize);
  assert.equal(result.ok, true, result.problem);
  const names = result.settings.inputNames;
  assert.deepEqual(Object.keys(names).sort(), ["__proto__", "constructor", "toString"]);
  assert.equal(Object.getPrototypeOf(names), Object.prototype);
  assert.equal({}.polluted, undefined);
});

// Written by the 3.19.1 code from made-up data. Moving to a later launcher depends on it staying readable.
test("a backup written by 3.19.1 restores completely", () => {
  const text = require("node:fs").readFileSync(
    require("node:path").join(__dirname, "fixtures/backup-from-3.19.1.json"),
    "utf8",
  );
  const target = settingsService().service;
  const result = readBackup(text, target.getSnapshot(), target.normalize);
  assert.equal(result.ok, true, result.problem);
  const saved = JSON.parse(text);
  assert.equal(saved.launcher, "3.19.1");
  for (const [name, value] of Object.entries(saved.settings)) {
    assert.deepEqual(JSON.parse(JSON.stringify(result.settings[name])), value, name);
  }
  assert.deepEqual(result.summary, { dock: 5, folders: 1, links: 1, hidden: 1 });
});
