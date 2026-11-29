// Q65B fork: which files may become an animated wallpaper, and the crash guard that sets one aside.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadTypeScript } = require("./helpers/load_typescript.cjs");
const { box, mp4, uint } = require("./helpers/mp4.cjs");
const { videoProblem, VIDEO_LIMITS } = loadTypeScript("launcher/src/shared/wallpaper/videoFiles.ts");
const { detectImageType } = loadTypeScript("launcher/src/shared/wallpaper/wallpaperFiles.ts");
const { VIDEO_TRIAL_FILE, videoTrial } = loadTypeScript("launcher/src/shared/wallpaper/videoTrial.ts");

const check = (data) =>
  videoProblem((offset, length) => {
    // On the TV, reading zero bytes is undefined: it must never be asked.
    assert.ok(length > 0, "empty read at " + offset);
    return data.subarray(offset, offset + length);
  }, data.length);

test("1080p H.264 up to 30 fps is accepted, with its index before or after the picture data", () => {
  for (const options of [{}, { indexFirst: true }, { scale: 25, delta: 1 }, { scale: 30, delta: 1, profile: 66 }]) {
    assert.equal(check(mp4(options)), null, JSON.stringify(options));
  }
  assert.equal(detectImageType(mp4()), "mp4");
});

test("larger, faster or differently coded videos are refused", () => {
  for (const [options, problem] of [
    [{ width: 3840, height: 2160 }, "video resolution too large"],
    [{ width: 1080, height: 1920 }, "video resolution too large"],
    [{ scale: 60, delta: 1 }, "video frame rate too high"],
    [{ codec: "hvc1" }, "unsupported video"],
    [{ profile: 110 }, "unsupported video"],
    [{ level: 51 }, "unsupported video"],
    [{ tracks: ["soun"] }, "unsupported video"],
    [{ tracks: ["vide", "vide"] }, "unsupported video"],
    [{ timing: false }, "unsupported video"],
    [{ width: 0 }, "video unreadable"],
    [{ delta: 0 }, "video unreadable"],
  ]) {
    assert.equal(check(mp4(options)), problem, JSON.stringify(options));
  }
});

test("damaged or hostile structures are refused without errors", () => {
  const good = mp4();
  const ftyp = box("ftyp", Buffer.from("isom"));
  for (const data of [
    ftyp,
    good.subarray(0, good.length - 1),
    Buffer.concat([good, Buffer.from([0, 0])]),
    // A box shorter than its own header would never advance.
    Buffer.concat([ftyp, uint(4), Buffer.from("free")]),
    Buffer.concat([ftyp, uint(1), Buffer.from("free")]),
    Buffer.concat([ftyp, ...Array.from({ length: VIDEO_LIMITS.MAX_BOXES }, () => box("free"))]),
    Buffer.concat([ftyp, box("moov", Buffer.alloc(VIDEO_LIMITS.MAX_INDEX_BYTES + 1))]),
    Buffer.concat([good, box("moov")]),
    Buffer.concat([box("free"), good]),
  ]) {
    assert.equal(typeof check(data), "string", data.length + " bytes");
  }
  assert.equal(check(Buffer.concat([ftyp, box("moov")])), "video unreadable");
  // Every shortened or altered copy gives a verdict rather than an error.
  for (let at = 0; at < good.length; at += 7) {
    const altered = Buffer.from(good);
    altered[at] ^= 0xff;
    for (const data of [altered, good.subarray(0, at)]) {
      assert.ok([null, "string"].includes(check(data) === null ? null : typeof check(data)));
    }
  }
});

test("a video on trial is set aside until chosen again; without a readable record none starts", () => {
  const data = new Map();
  const filesystem = {
    pathExists: (path) => data.has(path),
    openFile: (path, mode) => {
      if (mode === "w") data.set(path, "");
      return { close() {}, readString: () => data.get(path), writeString: (text) => data.set(path, text) };
    },
  };
  const trial = videoTrial({ tizen: { filesystem } });
  assert.equal(trial.blocked("file:///a.mp4"), false, "no record yet");
  assert.equal(trial.begin("file:///a.mp4"), true);
  assert.equal(trial.blocked("file:///a.mp4"), true);
  assert.equal(trial.blocked("file:///b.mp4"), false);
  trial.end("file:///b.mp4");
  assert.equal(data.get(VIDEO_TRIAL_FILE), "file:///a.mp4");
  trial.reset();
  assert.equal(trial.blocked("file:///a.mp4"), false);
  for (const host of [{}, { tizen: { filesystem: { openFile: filesystem.openFile } } }]) {
    const unknown = videoTrial(host);
    assert.equal(unknown.blocked("file:///a.mp4"), true);
    unknown.end("file:///a.mp4");
    unknown.reset();
  }
});
