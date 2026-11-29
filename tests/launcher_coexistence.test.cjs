const test = require("node:test");
const assert = require("node:assert/strict");
const { loadTypeScript } = require("./helpers/load_typescript.cjs");

const { watchForOtherLauncher } = loadTypeScript("launcher/src/app/watchForOtherLauncher.ts");

const run = (ids) => {
  const notices = [];
  let discovered;
  watchForOtherLauncher(
    {
      getSnapshot: () => ({ inventory: ids.map((id) => ({ id })) }),
      subscribeDiscovery: (listener) => (discovered = listener),
    },
    (key, duration) => notices.push([key, duration]),
  );
  discovered();
  return notices;
};

test("the page says when the earlier launcher is installed beside this one", () => {
  assert.deepEqual(run(["BlankDeck1.Home", "DclHome001.Home"]), [["coexistence.otherLauncher", 15000]]);
  assert.deepEqual(run(["BlankDeck1.Home", "org.tizen.netflix-app"]), []);
});
