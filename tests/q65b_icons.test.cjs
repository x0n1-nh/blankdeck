// Q65B fork: custom app icons in the saved settings, backups and artwork.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadTypeScript } = require("./helpers/load_typescript.cjs");
const { createSettingsService } = loadTypeScript("launcher/src/services/createSettingsService.ts");
const { createSettingsActions } = loadTypeScript("launcher/src/settings/state/createSettingsActions.ts");
const { createBackup, readBackup } = loadTypeScript("launcher/src/shared/backup/backupFormat.ts");
const { describeApp } = loadTypeScript("launcher/src/shared/apps/appPresentation.ts");

const settingsService = () => {
  const service = createSettingsService({
    storageKey: "k",
    locale: { timeFormat: () => "24", tempUnit: () => "C" },
    speedRange: { MIN: 0.25, MAX: 3 },
    storage: { getItem: () => null, setItem: () => {} },
  });
  service.load();
  return service;
};
const icon = (number) => ({ file: "icon-" + number + ".png", uri: "file:///data/icon-" + number + ".png" });
const plain = (value) => JSON.parse(JSON.stringify(value));

test("only this app's own icon files are accepted as custom icons", () => {
  const service = settingsService();
  service.update({
    customIcons: {
      "org.good": icon(1),
      "org.remote": { file: "icon-1.png", uri: "https://evil.example/icon-1.png" },
      "org.other": { file: "icon-1.png", uri: "file:///data/icon-2.png" },
      "org.wallpaper": { file: "wallpaper-1.png", uri: "file:///data/wallpaper-1.png" },
      "org.broken": null,
    },
  });
  assert.deepEqual(plain(service.getSnapshot().customIcons), { "org.good": icon(1) });
  service.update({ customIcons: "all" });
  assert.deepEqual(plain(service.getSnapshot().customIcons), {});
});

test("the saved icons keep their identity until one changes", () => {
  const service = settingsService();
  service.update({ customIcons: { a: icon(1) } });
  const before = service.getSnapshot().customIcons;
  service.update({ theme: "mint" });
  assert.equal(service.getSnapshot().customIcons, before);
  service.update({ customIcons: { a: icon(2) } });
  assert.notEqual(service.getSnapshot().customIcons, before);
});

test("a backup leaves icons out, and a restore keeps this TV's icons", () => {
  const source = settingsService();
  source.update({ home: ["a"], customIcons: { a: icon(1) } });
  const text = createBackup(source.getSnapshot(), "3.13.0", new Date(0));
  assert.doesNotMatch(text, /icon-1|customIcons/);
  const target = settingsService();
  target.update({ customIcons: { b: icon(2) } });
  const result = readBackup(text, target.getSnapshot(), target.normalize);
  assert.deepEqual(plain(result.settings.customIcons), { b: icon(2) });
});

test("setting, restoring and resetting icons deletes only the icons no app uses", () => {
  const service = settingsService();
  const removed = [];
  let all = 0;
  const actions = createSettingsActions(
    service,
    {
      wallpaper: {
        call: (action, params, done) => done({}),
        removeFile: (file) => removed.push(file),
        removeIcons: () => (all += 1),
      },
      config: { WEB_LINK_PREFIX: "__web." },
      defaultHome: () => [],
      applyBackground() {},
      applyClock() {},
      applySpeed() {},
      applyCardSize() {},
    },
    {},
    (action) => action(),
  );
  actions.setCustomIcon("a", icon(1));
  actions.setCustomIcon("b", icon(2));
  assert.deepEqual(removed, []);
  actions.setCustomIcon("a", icon(3));
  actions.clearCustomIcon("b");
  assert.deepEqual(removed, ["icon-1.png", "icon-2.png"], "only what was replaced");
  assert.equal(all, 0);
  actions.resetLauncher();
  assert.equal(all, 1);
  assert.deepEqual(plain(service.getSnapshot().customIcons), {});
});

test("a custom icon comes first and the app's own artwork remains behind it", () => {
  const app = { id: "x", name: "X", icon: "/usr/apps/x/icon.png" };
  assert.deepEqual(plain(describeApp(app, { tv: true }, icon(1).uri).artwork), [icon(1).uri, app.icon]);
  assert.deepEqual(plain(describeApp(app, { tv: true }).artwork), [app.icon]);
});
