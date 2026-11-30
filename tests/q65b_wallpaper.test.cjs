// Q65B fork: integration tests of the on-TV wallpaper service with real Node http on localhost.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("node:fs");
const http = require("node:http");
const https = require("https");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { loadTypeScript } = require("./helpers/load_typescript.cjs");

const { default: createWallpaperService } = loadTypeScript("launcher/src/service/createWallpaperService.ts");
const { WALLPAPER_LIMITS, detectImageType, imageSizeProblem, normalizeImageUrl } = loadTypeScript(
  "launcher/src/shared/wallpaper/wallpaperFiles.ts",
);
const { mp4 } = require("./helpers/mp4.cjs");
const { ICON_LIMITS } = loadTypeScript("launcher/src/shared/wallpaper/iconFiles.ts");
const { isPublicAddress, PUBLIC_DOWNLOAD_POLICY } = loadTypeScript("launcher/src/service/wallpaperNetwork.ts");

// Minimal files: only the headers that the size check reads are meaningful.
const uint32 = (value) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};
// A PNG chunk: length, type, data and a CRC that the checks do not read.
const chunk = (type, data = Buffer.alloc(0)) =>
  Buffer.concat([uint32(data.length), Buffer.from(type), data, uint32(0)]);
const png = (width, height, ...before) =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", Buffer.concat([uint32(width), uint32(height), Buffer.from([8, 6, 0, 0, 0])])),
    ...before,
    chunk("IDAT", Buffer.alloc(64, 1)),
    chunk("IEND"),
  ]);
const segment = (marker, data) =>
  Buffer.concat([Buffer.from([0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 255]), data]);
const frame = (width, height, marker = 0xc0) =>
  segment(marker, Buffer.from([8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0]));
const jpeg = (...parts) => Buffer.concat([Buffer.from([0xff, 0xd8]), ...parts, Buffer.alloc(64, 2)]);
const PNG = png(1920, 1080);
const JPEG = jpeg(segment(0xe0, Buffer.alloc(14, 0)), frame(3840, 2160));

// Lets a test download from a local server: names resolve as listed and only these addresses pass.
const localPolicy = (names, allowed = ["127.0.0.1"]) => {
  const asked = [];
  return {
    asked,
    allowAddress: (address) => allowed.includes(address),
    allowPort: () => true,
    resolve: (hostname, done) => {
      asked.push(hostname);
      const addresses = names[hostname] || [hostname];
      done(
        null,
        addresses.map((address) => ({ address, family: 4 })),
      );
    },
  };
};

const setup = (options = { downloadPolicy: localPolicy({}) }, files = {}) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "aerotizen-wallpaper-"));
  Object.entries(files).forEach(([name, data]) => fs.writeFileSync(path.join(folder, name), data));
  const events = [];
  const host = {
    filesystem: {
      resolve: (name, done) => done({ toURI: () => "file://" + folder + "/" }),
    },
  };
  const service = createWallpaperService(host, (event, data) => events.push([event, data]), options);
  // Route requests through the same handler the loopback server uses.
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const query = Object.fromEntries(url.searchParams);
    if (!service.handle(req, res, url.pathname, query)) {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => {
      // As in the service: the key exists once the port is owned.
      service.activate();
      const key = fs.readFileSync(path.join(folder, "wallpaper-key"), "utf8");
      resolve({ folder, events, key, service, server, port: server.address().port });
    }),
  );
};
// What the upload page sends.
const pinHeaders = (pin) => ({ "X-PIN": pin, "Content-Type": "application/octet-stream" });
const request = (port, method, pathname, { headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: pathname, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString();
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on("error", reject);
    req.end(body);
  });
const waitFor = async (check, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("timed out");
};
const close = (h) => {
  h.service.dispose();
  h.server.close();
  fs.rmSync(h.folder, { recursive: true, force: true });
};

test("the watcher's switch is authorized by the same private key", async () => {
  const h = await setup();
  try {
    assert.equal(h.service.authorizes(h.key), true);
    for (const candidate of [undefined, "", "0".repeat(32), [h.key]]) {
      assert.equal(h.service.authorizes(candidate), false, String(candidate));
    }
  } finally {
    close(h);
  }
  assert.equal(createWallpaperService(null, () => {}).authorizes(""), null, "no stored key");
});

// The launcher sends its key to whatever listens on the service port. The key must therefore exist only while this
// service owns that port, and each time it takes the port a new one must be made.
const privateFolder = (files = {}) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "aerotizen-key-"));
  Object.entries(files).forEach(([name, data]) => fs.writeFileSync(path.join(folder, name), data));
  const host = { filesystem: { resolve: (name, done) => done({ toURI: () => "file://" + folder + "/" }) } };
  return { folder, host, key: () => path.join(folder, "wallpaper-key") };
};

test("no key is stored until the service owns its port, and a key from an earlier run is removed", () => {
  const p = privateFolder({ "wallpaper-key": "1".repeat(32), "wallpaper-key.part": "half" });
  try {
    const service = createWallpaperService(p.host, () => {});
    assert.equal(fs.existsSync(p.key()), false, "the old key is gone and no new one exists");
    assert.equal(fs.existsSync(p.key() + ".part"), false);
    assert.equal(service.authorizes("1".repeat(32)), null, "no key stored");
    service.activate();
    const key = fs.readFileSync(p.key(), "utf8");
    assert.match(key, /^[0-9]{32}$/);
    assert.notEqual(key, "1".repeat(32));
    assert.equal(fs.statSync(p.key()).mode & 0o077, 0);
    assert.equal(service.authorizes(key), true);
    service.dispose();
  } finally {
    fs.rmSync(p.folder, { recursive: true, force: true });
  }
});

test("a key taken from a service that no longer owns the port is of no use to the next one", () => {
  const p = privateFolder();
  try {
    const first = createWallpaperService(p.host, () => {});
    first.activate();
    const captured = fs.readFileSync(p.key(), "utf8");
    // The service stops, or a program takes its port while it restarts, and the new service takes the port later.
    first.dispose();
    assert.equal(fs.existsSync(p.key()), false, "the key leaves with the service");
    const second = createWallpaperService(p.host, () => {});
    assert.equal(second.authorizes(captured), null, "nothing is stored while the port is not owned");
    second.activate();
    const current = fs.readFileSync(p.key(), "utf8");
    assert.notEqual(current, captured);
    assert.equal(second.authorizes(captured), false, "the captured key is refused");
    assert.equal(second.authorizes(current), true);
    second.dispose();
  } finally {
    fs.rmSync(p.folder, { recursive: true, force: true });
  }
});

test("the key is stored when the port is owned before or after the private folder answers", () => {
  let answer;
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "aerotizen-key-"));
  const host = {
    filesystem: { resolve: (name, done) => (answer = () => done({ toURI: () => "file://" + folder + "/" })) },
  };
  try {
    const service = createWallpaperService(host, () => {});
    service.activate();
    assert.equal(fs.existsSync(path.join(folder, "wallpaper-key")), false, "the folder is not known yet");
    answer();
    assert.match(fs.readFileSync(path.join(folder, "wallpaper-key"), "utf8"), /^[0-9]{32}$/);
    service.dispose();
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("the wallpaper routes refuse every request while no key exists", async () => {
  const h = await setup();
  try {
    h.service.dispose();
    const reply = await request(h.port, "GET", "/wallpaper/state?k=" + h.key);
    assert.equal(reply.status, 503);
  } finally {
    close(h);
  }
});

test("loopback routes need the private key; the key file is private and new per start", async () => {
  const h = await setup();
  try {
    assert.match(h.key, /^[0-9]{32}$/);
    assert.equal(fs.statSync(path.join(h.folder, "wallpaper-key")).mode & 0o077, 0, "key not readable by others");
    assert.equal((await request(h.port, "GET", "/wallpaper/state")).status, 403);
    assert.equal((await request(h.port, "GET", "/wallpaper/state?k=" + "0".repeat(32))).status, 403);
    const ok = await request(h.port, "GET", "/wallpaper/state?k=" + h.key);
    assert.equal(ok.status, 200);
    assert.equal(typeof ok.json.request, "number", "the newest request number");
    delete ok.json.request;
    assert.deepEqual(ok.json, {
      ready: true,
      busy: false,
      download: null,
      lastError: null,
      errorRequest: null,
      current: null,
      received: null,
      import: null,
    });
    assert.equal((await request(h.port, "GET", "/wallpaper/delete?k=" + h.key)).status, 405, "changes need POST");
  } finally {
    close(h);
  }
});

test("phone/computer import: PIN required, image validated, one image then the page closes", async () => {
  const h = await setup();
  try {
    const started = await request(h.port, "POST", "/wallpaper/import/start?k=" + h.key);
    const session = started.json.import;
    assert.match(session.pin, /^[0-9]{6}$/);
    assert.equal(session.port, WALLPAPER_LIMITS.IMPORT_PORT);
    const port = session.port;
    await waitFor(async () => (await request(port, "GET", "/").catch(() => ({}))).status === 200);
    const page = await request(port, "GET", "/");
    assert.match(page.text, /<input id="f" type="file"/);
    assert.doesNotMatch(page.text, /https?:\/\/(?!localhost)/, "the upload page loads nothing from the Internet");
    const wrong = await request(port, "POST", "/upload", { headers: pinHeaders("000000"), body: PNG });
    assert.equal(wrong.status, session.pin === "000000" ? 200 : 403);
    const notImage = await request(port, "POST", "/upload", {
      headers: pinHeaders(session.pin),
      body: Buffer.from("<html>"),
    });
    assert.equal(notImage.status, 415);
    const uploaded = await request(port, "POST", "/upload", { headers: pinHeaders(session.pin), body: PNG });
    assert.equal(uploaded.status, 200);
    const state = (await request(h.port, "GET", "/wallpaper/state?k=" + h.key)).json;
    assert.match(state.current.file, /^wallpaper-\d+\.png$/);
    assert.equal(state.current.uri, "file://" + h.folder + "/" + state.current.file);
    assert.equal(state.import, null, "the upload page closed after one image");
    assert.deepEqual(fs.readFileSync(path.join(h.folder, state.current.file)), PNG);
    await assert.rejects(request(port, "GET", "/"), "nothing listens on the LAN port any more");
  } finally {
    close(h);
  }
});

test("repeated wrong PINs close the import page", async () => {
  const h = await setup();
  try {
    const { pin, port } = (await request(h.port, "POST", "/wallpaper/import/start?k=" + h.key)).json.import;
    await waitFor(async () => (await request(port, "GET", "/").catch(() => ({}))).status === 200);
    const wrongPin = pin === "111111" ? "222222" : "111111";
    for (let attempt = 0; attempt < WALLPAPER_LIMITS.MAX_PIN_FAILURES; attempt++) {
      await request(port, "POST", "/upload", { headers: pinHeaders(wrongPin), body: PNG });
    }
    assert.equal((await request(h.port, "GET", "/wallpaper/state?k=" + h.key)).json.import, null);
  } finally {
    close(h);
  }
});

test("download from a web address follows a redirect, keeps only the newest image and rejects non-images", async () => {
  const h = await setup();
  const origin = http.createServer((req, res) => {
    if (req.url === "/moved") {
      res.writeHead(302, { Location: "/photo.jpg" });
      res.end();
    } else if (req.url === "/photo.jpg") {
      // Many image hosts (e.g. Wikimedia) refuse requests without a User-Agent.
      if (!/^BlankDeck-TV /.test(req.headers["user-agent"] || "")) {
        res.writeHead(403);
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "image/jpeg" });
      res.end(JPEG);
    } else {
      res.writeHead(200, { "Content-Type": "image/jpeg" });
      res.end("<html>not an image</html>");
    }
  });
  await new Promise((resolve) => origin.listen(0, "127.0.0.1", resolve));
  // Tests use a dotted loopback name so the address passes the "host with a dot" rule.
  const base = "http://127.0.0.1:" + origin.address().port;
  try {
    fs.writeFileSync(path.join(h.folder, "wallpaper-1.png"), PNG);
    const started = await request(
      h.port,
      "POST",
      "/wallpaper/download?k=" + h.key + "&url=" + encodeURIComponent(base + "/moved"),
    );
    assert.equal(started.status, 200);
    const done = await waitFor(async () => {
      const state = (await request(h.port, "GET", "/wallpaper/state?k=" + h.key)).json;
      return !state.busy && state.current && state.current.file.endsWith(".jpg") ? state : null;
    });
    assert.deepEqual(
      fs.readdirSync(h.folder).filter((name) => name.startsWith("wallpaper-") && name !== "wallpaper-key"),
      [done.current.file],
    );
    await request(h.port, "POST", "/wallpaper/download?k=" + h.key + "&url=" + encodeURIComponent(base + "/page"));
    const failed = await waitFor(async () => {
      const state = (await request(h.port, "GET", "/wallpaper/state?k=" + h.key)).json;
      return !state.busy && state.lastError ? state : null;
    });
    assert.match(failed.lastError, /not a JPEG or PNG/);
    assert.equal(failed.current.file, done.current.file, "a rejected download keeps the current image");
    const invalid = await request(
      h.port,
      "POST",
      "/wallpaper/download?k=" + h.key + "&url=" + encodeURIComponent("file:///etc/passwd"),
    );
    assert.equal(invalid.status, 200);
    const rejected = await waitFor(
      async () => (await request(h.port, "GET", "/wallpaper/state?k=" + h.key)).json.lastError === "invalid address",
    );
    assert.ok(rejected);
    await request(h.port, "POST", "/wallpaper/delete?k=" + h.key);
    assert.equal((await request(h.port, "GET", "/wallpaper/state?k=" + h.key)).json.current, null);
  } finally {
    origin.close();
    close(h);
  }
});

// ---- Hardening after the 2026-11-27 security review ----

const api = (h, method, route, params = {}) =>
  request(h.port, method, "/wallpaper/" + route + "?" + new URLSearchParams({ k: h.key, ...params }));
const stateOf = async (h) => (await api(h, "GET", "state")).json;
const settled = (h) =>
  waitFor(async () => {
    const state = await stateOf(h);
    return state.busy ? null : state;
  });
const pictures = (h) =>
  fs
    .readdirSync(h.folder)
    .filter((name) => name !== "wallpaper-key")
    .sort();
const fetchAddress = async (h, address, params = {}) => {
  assert.equal((await api(h, "POST", "download", { url: address, ...params })).status, 200);
  return settled(h);
};
const serve = async (handler) => {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({ url: req.url, host: req.headers.host });
    handler(req, res);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const stop = () => {
    server.closeAllConnections?.();
    server.close();
  };
  return { requests, port: server.address().port, stop };
};
const image = (data) => (req, res) => {
  res.writeHead(200, { "Content-Length": data.length });
  res.end(data);
};
// Fails the test if anything is thrown outside a request handler or a timer.
const noUncaughtErrors = async (run) => {
  const errors = [];
  const listener = (error) => errors.push(error);
  process.on("uncaughtException", listener);
  try {
    await run();
    await new Promise((resolve) => setTimeout(resolve, 100));
  } finally {
    process.removeListener("uncaughtException", listener);
  }
  assert.deepEqual(errors, []);
};

test("picture size: large recorded photos pass, oversized or unreadable dimensions are refused", () => {
  assert.equal(imageSizeProblem(jpeg(frame(10109, 4542)), "jpg"), null, "recorded as working on the TV");
  assert.equal(imageSizeProblem(jpeg(frame(8000, 6000, 0xc2)), "jpg"), null, "progressive frame");
  assert.equal(imageSizeProblem(jpeg(Buffer.from([0xff]), frame(100, 100)), "jpg"), null, "fill byte");
  assert.equal(imageSizeProblem(png(3840, 2160), "png"), null);
  for (const [width, height] of [
    [20000, 20000],
    [12001, 10],
    [10, 12001],
    [8000, 6300],
  ]) {
    assert.equal(imageSizeProblem(png(width, height), "png"), "image resolution too large", width + "x" + height);
  }
  assert.equal(imageSizeProblem(jpeg(frame(12000, 9000)), "jpg"), "image resolution too large");
  const unreadable = "image dimensions unreadable";
  assert.equal(imageSizeProblem(png(0, 100), "png"), unreadable);
  assert.equal(imageSizeProblem(png(100, 100).subarray(0, 20), "png"), unreadable);
  assert.equal(imageSizeProblem(jpeg(segment(0xe0, Buffer.alloc(14, 0))), "jpg"), unreadable, "no frame header");
  assert.equal(imageSizeProblem(jpeg(segment(0xda, Buffer.alloc(8, 0)), frame(10, 10)), "jpg"), unreadable);
  assert.equal(imageSizeProblem(jpeg(frame(100, 100)).subarray(0, 8), "jpg"), unreadable, "truncated");
  // A thumbnail inside camera metadata must not hide the size of the main picture.
  const thumbnail = segment(0xe1, frame(160, 90));
  assert.equal(imageSizeProblem(jpeg(thumbnail, frame(20000, 20000)), "jpg"), "image resolution too large");
  assert.equal(detectImageType(Buffer.from("RIFF\0\0\0\0WEBPVP8 ")), null);
});

test("web addresses: no user names, bad ports or IPv6 literals; the scheme is lower-cased", () => {
  assert.equal(normalizeImageUrl("HTTPS://Images.Example.com/A.jpg"), "https://Images.Example.com/A.jpg");
  assert.equal(normalizeImageUrl("http://a.example:65535/x?y#z"), "http://a.example:65535/x?y#z");
  for (const bad of [
    "https://images.example.com@192.168.1.1/",
    "https://user:secret@images.example.com/",
    "http://a.example:99999/",
    "http://a.example:0/",
    "http://[::ffff:127.0.0.1]/",
    "http://a.example\\@internal.example/",
  ]) {
    assert.equal(normalizeImageUrl(bad), null, bad);
  }
});

test("destinations: only public addresses and the web ports are allowed", () => {
  for (const address of ["93.184.215.14", "8.8.8.8", "172.32.0.1", "100.128.0.1", "223.255.255.254"]) {
    assert.equal(isPublicAddress(address, 4), true, address);
  }
  for (const address of [
    "0.0.0.0",
    "10.0.0.1",
    "100.64.0.1",
    "127.0.0.1",
    "127.255.0.9",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "300.1.1.1",
    "text",
  ]) {
    assert.equal(isPublicAddress(address, 4), false, address);
  }
  for (const address of ["2606:4700::6810:84e5", "2a00:1450:4001:80b::200e", "2001:4860:4860::8888"]) {
    assert.equal(isPublicAddress(address, 6), true, address);
  }
  for (const address of [
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:8.8.8.8",
    "64:ff9b::7f00:1",
    "fc00::1",
    "fd12::1",
    "fe80::1",
    "ff02::1",
    "2001::1",
    "2001:db8::1",
    "2002:7f00:1::",
  ]) {
    assert.equal(isPublicAddress(address, 6), false, address);
  }
  assert.deepEqual([80, 443, 47790, 8001, 22].map(PUBLIC_DOWNLOAD_POLICY.allowPort), [true, true, false, false, false]);
});

// These names are numbers: the system resolver reads them without any network request.
test("the real policy refuses every spelling of a local address", async () => {
  const h = await setup({});
  try {
    for (const host of ["127.0.0.1", "127.1", "10.0.0.1", "192.168.1.1", "169.254.169.254", "127.0.0.1:8001"]) {
      assert.equal((await fetchAddress(h, "http://" + host + "/x")).lastError, "address not allowed", host);
    }
    assert.deepEqual(pictures(h), []);
  } finally {
    close(h);
  }
});

test("one private DNS answer refuses a name before any connection", async () => {
  const origin = await serve(image(PNG));
  const h = await setup({ downloadPolicy: localPolicy({ "mixed.example": ["127.0.0.1", "10.0.0.1"] }) });
  try {
    const state = await fetchAddress(h, "http://mixed.example:" + origin.port + "/x");
    assert.equal(state.lastError, "address not allowed");
    assert.equal(origin.requests.length, 0);
  } finally {
    origin.stop();
    close(h);
  }
});

test("the connection goes to the checked address and keeps the host name", async () => {
  const origin = await serve(image(PNG));
  const policy = localPolicy({ "pictures.example": ["127.0.0.1"] });
  const h = await setup({ downloadPolicy: policy });
  try {
    const state = await fetchAddress(h, "http://pictures.example:" + origin.port + "/a.png");
    assert.equal(state.lastError, null);
    assert.deepEqual(origin.requests, [{ url: "/a.png", host: "pictures.example:" + origin.port }]);
    assert.deepEqual(policy.asked, ["pictures.example"], "resolved once");
  } finally {
    origin.stop();
    close(h);
  }
});

test("redirects are checked again; bad ones fail without a crash and free the service", async () => {
  let location = "";
  const origin = await serve((req, res) => {
    res.writeHead(302, { Location: location });
    res.end();
  });
  const h = await setup({ downloadPolicy: localPolicy({ "inside.example": ["10.0.0.1"] }) });
  const base = "http://127.0.0.1:" + origin.port + "/";
  try {
    await noUncaughtErrors(async () => {
      for (const [target, reason] of [
        ["http://inside.example/admin", "address not allowed"],
        ["http://a.example:99999/", "invalid address"],
        // The scheme-less form is only for typed addresses: here it is a scheme named "a.example".
        ["a.example:80/x", "invalid address"],
        ["file:///etc/passwd", "invalid address"],
        ["http://user@a.example/", "invalid address"],
        [base + "again", "too many redirects"],
      ]) {
        location = target;
        const state = await fetchAddress(h, base);
        assert.equal(state.lastError, reason, target);
        assert.equal(state.busy, false, target);
      }
    });
  } finally {
    origin.stop();
    close(h);
  }
});

test("a secure download never follows a redirect to plain http", async () => {
  const original = https.request;
  https.request = (options, respond) => {
    const fake = {
      on: () => fake,
      abort: () => {},
      end: () => {
        setImmediate(() => respond({ statusCode: 302, headers: { location: "http://127.0.0.1/x" }, resume: () => {} }));
      },
    };
    return fake;
  };
  const h = await setup();
  try {
    assert.equal((await fetchAddress(h, "https://127.0.0.1/x")).lastError, "address not allowed");
  } finally {
    https.request = original;
    close(h);
  }
});

test("upper-case schemes, silent servers and cut-off bodies never leave an uncaught error", async () => {
  const silent = await serve(() => {});
  const cut = await serve((req, res) => {
    res.writeHead(200, { "Content-Length": PNG.length + 500 });
    res.write(PNG, () => res.socket.destroy());
  });
  const h = await setup({ downloadPolicy: localPolicy({}), downloadTimeoutMs: 300 });
  try {
    await noUncaughtErrors(async () => {
      // An https request to a plain server fails; before the fix the capital letters threw.
      assert.ok((await fetchAddress(h, "HTTPS://127.0.0.1:" + silent.port + "/x")).lastError);
      assert.equal((await fetchAddress(h, "http://127.0.0.1:" + silent.port + "/x")).lastError, "timeout");
      assert.ok((await fetchAddress(h, "http://127.0.0.1:" + cut.port + "/x")).lastError);
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    assert.deepEqual(pictures(h), [], "an incomplete download is not saved");
  } finally {
    silent.stop();
    cut.stop();
    close(h);
  }
});

test("delete cancels a running download", async () => {
  const silent = await serve(() => {});
  const h = await setup();
  try {
    await api(h, "POST", "download", { url: "http://127.0.0.1:" + silent.port + "/x" });
    await waitFor(() => silent.requests.length === 1);
    const state = (await api(h, "POST", "delete")).json;
    assert.equal(state.busy, false);
    assert.equal(state.lastError, "cancelled");
  } finally {
    silent.stop();
    close(h);
  }
});

test("oversized pictures and WebP are refused and the current picture stays", async () => {
  let body = png(20000, 20000);
  const origin = await serve((req, res) => image(body)(req, res));
  const h = await setup();
  const address = "http://127.0.0.1:" + origin.port + "/x";
  try {
    fs.writeFileSync(path.join(h.folder, "wallpaper-1.png"), PNG);
    assert.equal((await fetchAddress(h, address)).lastError, "image resolution too large");
    body = Buffer.from("RIFF\0\0\0\0WEBPVP8 ");
    assert.equal((await fetchAddress(h, address)).lastError, "not a JPEG or PNG image");
    assert.deepEqual(pictures(h), ["wallpaper-1.png"]);
  } finally {
    origin.stop();
    close(h);
  }
});

test("receiving a picture keeps the one in use until a later save", async () => {
  const origin = await serve(image(JPEG));
  const h = await setup();
  const address = "http://127.0.0.1:" + origin.port + "/x";
  try {
    fs.writeFileSync(path.join(h.folder, "wallpaper-1.png"), PNG);
    const first = (await fetchAddress(h, address, { keep: "wallpaper-1.png" })).current.file;
    assert.deepEqual(pictures(h), ["wallpaper-1.png", first].sort());
    // The panel may apply the picture received for the previous request at any moment, so the next request
    // keeps it too. Unused pictures last at most one request longer.
    const second = (await fetchAddress(h, address, { keep: "wallpaper-1.png" })).current.file;
    assert.deepEqual(pictures(h), ["wallpaper-1.png", first, second].sort());
    const third = (await fetchAddress(h, address, { keep: "wallpaper-1.png" })).current.file;
    assert.deepEqual(pictures(h), ["wallpaper-1.png", second, third].sort(), "older unused pictures are deleted");
    const fourth = (await fetchAddress(h, address, { keep: "../wallpaper-key" })).current.file;
    assert.deepEqual(pictures(h), [third, fourth].sort());
  } finally {
    origin.stop();
    close(h);
  }
});

test("start-up removes partial files; delete also removes an old WebP; WebP is never offered", async () => {
  const h = await setup(undefined, {
    "wallpaper-5.jpg.part": "half",
    "wallpaper-key.part": "half",
    "wallpaper-9.webp": "old",
    "unrelated.txt": "keep",
  });
  try {
    assert.deepEqual(pictures(h), ["unrelated.txt", "wallpaper-9.webp"]);
    assert.equal((await stateOf(h)).current, null);
    await api(h, "POST", "delete");
    assert.deepEqual(pictures(h), ["unrelated.txt"]);
  } finally {
    close(h);
  }
});

const openImport = async (h) => {
  const session = (await api(h, "POST", "import/start")).json.import;
  await waitFor(async () => (await request(session.port, "GET", "/").catch(() => ({}))).status === 200);
  return session;
};
// An authenticated upload that sends half of its picture and then waits.
const halfUpload = async (session) => {
  const upload = http.request({
    host: "127.0.0.1",
    port: session.port,
    method: "POST",
    path: "/upload",
    headers: { ...pinHeaders(session.pin), "Content-Length": JPEG.length },
  });
  const result = { closed: false, status: null, upload };
  upload.on("response", (res) => {
    result.status = res.statusCode;
    res.resume();
  });
  upload.on("error", () => {});
  upload.on("close", () => (result.closed = true));
  upload.write(JPEG.subarray(0, 20));
  await new Promise((resolve) => setTimeout(resolve, 150));
  return result;
};

for (const [name, end, options] of [
  ["cancel", (h) => api(h, "POST", "import/stop")],
  ["restart", (h) => api(h, "POST", "import/start")],
  ["service stop", (h) => h.service.dispose()],
  ["expiry", () => {}, { importTtlMs: 700 }],
]) {
  test("closing the import on " + name + " destroys an upload in progress and saves nothing", async () => {
    const h = await setup(options || {});
    try {
      const upload = await halfUpload(await openImport(h));
      assert.equal(upload.closed, false);
      await end(h);
      await waitFor(() => upload.closed, 3000);
      assert.equal(upload.status, null);
      assert.deepEqual(pictures(h), []);
    } finally {
      close(h);
    }
  });
}

test("one upload at a time; a second one with the same PIN is refused", async () => {
  const h = await setup();
  try {
    const session = await openImport(h);
    const first = await halfUpload(session);
    const second = await request(session.port, "POST", "/upload", { headers: pinHeaders(session.pin), body: PNG });
    assert.equal(second.status, 409);
    first.upload.end(JPEG.subarray(20));
    await waitFor(() => first.status === 200);
    assert.equal(pictures(h).length, 1);
    assert.equal((await stateOf(h)).import, null);
    await assert.rejects(request(session.port, "GET", "/"));
  } finally {
    close(h);
  }
});

test("requests that another web page could send neither guess nor use up the PIN attempts", async () => {
  const h = await setup();
  try {
    const session = await openImport(h);
    for (let attempt = 0; attempt < WALLPAPER_LIMITS.MAX_PIN_FAILURES + 1; attempt++) {
      for (const headers of [{}, { "X-PIN": session.pin }, { "Content-Type": "application/octet-stream" }]) {
        assert.equal((await request(session.port, "POST", "/upload", { headers, body: PNG })).status, 400);
      }
      const rebound = await request(session.port, "POST", "/upload", {
        headers: { ...pinHeaders("000000"), Host: "evil.example:" + session.port },
        body: PNG,
      });
      assert.equal(rebound.status, 421);
    }
    assert.ok((await stateOf(h)).import, "still open");
    assert.deepEqual(pictures(h), []);
  } finally {
    close(h);
  }
});

test("the upload page has a strict policy and says the connection is not encrypted", async () => {
  const h = await setup();
  try {
    const session = await openImport(h);
    const page = await new Promise((resolve) =>
      http.get({ host: "127.0.0.1", port: session.port, path: "/" }, (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => resolve({ headers: res.headers, text }));
      }),
    );
    const policy = page.headers["content-security-policy"];
    assert.match(policy, /default-src 'none'/);
    assert.match(policy, /frame-ancestors 'none'/);
    const nonce = /script-src 'nonce-([0-9]+)'/.exec(policy)[1];
    assert.ok(page.text.includes('<script nonce="' + nonce + '">'));
    assert.equal(page.headers["x-frame-options"], "DENY");
    assert.match(page.text, /not encrypted/i);
    assert.doesNotMatch(page.text, /webp/i);
  } finally {
    close(h);
  }
});

test("without a secure random source no PIN is issued and nothing listens", async () => {
  const h = await setup();
  const original = crypto.randomBytes;
  crypto.randomBytes = () => {
    throw new Error("no entropy");
  };
  try {
    assert.equal((await api(h, "POST", "import/start")).status, 500);
    assert.equal((await stateOf(h)).import, null);
    await assert.rejects(
      new Promise((resolve, reject) => {
        const probe = net.connect(WALLPAPER_LIMITS.IMPORT_PORT, "127.0.0.1", resolve);
        probe.on("error", reject);
      }),
    );
  } finally {
    crypto.randomBytes = original;
    close(h);
  }
});

// ---- USB import and direct deletion on the launcher side ----

const { createWallpaperPlatform } = loadTypeScript("launcher/src/platform/tizen/createWallpaperPlatform.ts");

const usbDrive = (
  data,
  { copyFails = false, size = data.length, stored = [], copied = data, storedDuringCopy = [] } = {},
) => {
  const files = new Set(stored);
  const log = [];
  // Bytes read from the copy on the TV.
  const read = { copy: 0 };
  const filesystem = {
    openFile: (target) => {
      let position = 0;
      const content = target.startsWith("wgt-private/") ? copied : data;
      return {
        close: () => {},
        // As in the Tizen API, reading moves the position forward.
        readData: (count) => {
          const part = content.subarray(position, position + count);
          position += part.length;
          read.copy += target.startsWith("wgt-private/") ? part.length : 0;
          return part;
        },
        seek: (offset, whence) => (position = whence === "END" ? size : offset),
      };
    },
    copyFile: (source, target, overwrite, done, failed) => {
      files.add(target.split("/").pop());
      storedDuringCopy.forEach((name) => files.add(name));
      log.push("copy " + target.replace(/[0-9]+/, "N"));
      (copyFails ? failed : done)();
    },
    // As in the Tizen API, the second argument is a new name in the same folder, never a path.
    rename: (from, newName, done, failed) => {
      if (newName.includes("/")) {
        failed();
        return;
      }
      files.delete(from.split("/").pop());
      files.add(newName);
      log.push("rename");
      done();
    },
    deleteFile: (target) => files.delete(target.split("/").pop()),
    listDirectory: (folder, done) => done([...files]),
    toURI: (target) => "file:///data/" + target.split("/").pop(),
  };
  const platform = createWallpaperPlatform({ AeroTizen: { tizen: { filesystem } } }, "http://127.0.0.1:1");
  const copy = () => new Promise((resolve) => platform.copyFromUsb({ name: "a", path: "usb/a" }, (...r) => resolve(r)));
  return { copy, files, log, platform, read };
};

test("USB: a good picture is copied under a temporary name, then replaces the older ones", async () => {
  const drive = usbDrive(JPEG, { stored: ["wallpaper-1.png", "wallpaper-2.webp", "wallpaper-key"] });
  const [copied] = await drive.copy();
  assert.match(copied.file, /^wallpaper-[0-9]+\.jpg$/);
  assert.deepEqual(drive.log, ["copy wgt-private/wallpaper-N.jpg.part", "rename"]);
  assert.deepEqual([...drive.files].sort(), [copied.file, "wallpaper-key"].sort());
});

test("USB: large, unreadable or unsupported files are not copied; a broken copy leaves nothing", async () => {
  for (const [data, options, problem] of [
    [JPEG, { size: WALLPAPER_LIMITS.MAX_BYTES + 1 }, "size"],
    [JPEG, { size: 0 }, "size"],
    [png(20000, 20000), {}, "image resolution too large"],
    [jpeg(segment(0xe0, Buffer.alloc(14, 0))), {}, "image dimensions unreadable"],
    [Buffer.from("RIFF\0\0\0\0WEBPVP8 "), {}, "type"],
  ]) {
    const drive = usbDrive(data, options);
    assert.deepEqual(await drive.copy(), [null, problem]);
    assert.deepEqual(drive.log, [], problem);
  }
  const broken = usbDrive(JPEG, { copyFails: true, stored: ["wallpaper-1.png"] });
  assert.deepEqual(await broken.copy(), [null, "copy"]);
  assert.deepEqual([...broken.files], ["wallpaper-1.png"]);
});

test("reset without the service deletes the stored pictures and keeps the key", async () => {
  const drive = usbDrive(JPEG, { stored: ["wallpaper-1.png", "wallpaper-3.jpg.part", "wallpaper-key"] });
  drive.platform.removeFiles();
  await waitFor(() => drive.files.size === 1);
  assert.deepEqual([...drive.files], ["wallpaper-key"]);
});

// ---- The picture in use must survive every order of imports (second review) ----

const { followWallpaper, waitForRequest } = loadTypeScript("launcher/src/shared/wallpaper/wallpaperFiles.ts");

// The settings panel: remembers the picture in use and the requests it started, and applies what the service
// reports for them, as CustomImageSettings does.
const panel = (h, inUse) => {
  const self = {
    inUse,
    wait: null,
    follow: (state) => {
      const step = followWallpaper(self.wait, state, self.inUse);
      self.wait = step.wait;
      if (step.apply) self.inUse = step.apply.file;
      return step.apply;
    },
    start: async (route, params = {}) => {
      const state = (await api(h, "POST", route, { keep: self.inUse, ...params })).json;
      self.wait = waitForRequest(self.wait, route === "download" ? state.download : state.import.request);
      self.follow(state);
      return state;
    },
    apply: async () => self.follow(await stateOf(h)),
    assertStored: (step) => assert.ok(pictures(h).includes(self.inUse), step + ": " + self.inUse + " is stored"),
  };
  return self;
};

test("a picture received after the panel was left is never applied by a later import and then deleted", async () => {
  const origin = await serve(image(JPEG));
  const h = await setup(undefined, { "wallpaper-1.png": PNG });
  const view = panel(h, "wallpaper-1.png");
  try {
    // A download finishes after the user has left the panel: nothing applies it.
    const left = (await fetchAddress(h, "http://127.0.0.1:" + origin.port + "/x", { keep: view.inUse })).received;
    // Later the user starts an upload. The earlier download must not be offered as its result.
    const session = (await view.start("import/start")).import;
    assert.equal(await view.apply(), null);
    view.assertStored("after starting the upload");
    await waitFor(async () => (await request(session.port, "GET", "/").catch(() => ({}))).status === 200);
    await request(session.port, "POST", "/upload", { headers: pinHeaders(session.pin), body: PNG });
    assert.ok(await view.apply(), "the uploaded picture is applied");
    view.assertStored("after the upload");
    // The unapplied download was the last received picture when the upload started, so it lasts one request more.
    assert.deepEqual(
      pictures(h).filter((name) => name !== view.inUse),
      [left.file, "wallpaper-1.png"].sort(),
    );
  } finally {
    origin.stop();
    close(h);
  }
});

test("a slow download never deletes pictures stored after it started", async () => {
  let release;
  const origin = await serve((req, res) => (release = () => image(JPEG)(req, res)));
  const h = await setup(undefined, { "wallpaper-1.png": PNG });
  try {
    await api(h, "POST", "download", { url: "http://127.0.0.1:" + origin.port + "/x", keep: "wallpaper-1.png" });
    await waitFor(() => release);
    // Meanwhile the user picks a picture from USB, which replaces the one in use.
    fs.writeFileSync(path.join(h.folder, "wallpaper-2.png"), PNG);
    fs.unlinkSync(path.join(h.folder, "wallpaper-1.png"));
    release();
    await settled(h);
    assert.ok(pictures(h).includes("wallpaper-2.png"));
    assert.equal(pictures(h).length, 2);
  } finally {
    origin.stop();
    close(h);
  }
});

test("USB: a copy that differs from the checked file is discarded", async () => {
  const drive = usbDrive(JPEG, { copied: png(20000, 20000), stored: ["wallpaper-1.png"] });
  assert.deepEqual(await drive.copy(), [null, "image resolution too large"]);
  assert.deepEqual([...drive.files], ["wallpaper-1.png"]);
});

test("an oversized upload is refused, nothing is saved and the page stays open for another picture", async () => {
  const h = await setup();
  try {
    const session = await openImport(h);
    const send = (body) => request(session.port, "POST", "/upload", { headers: pinHeaders(session.pin), body });
    assert.equal((await send(png(20000, 20000))).status, 415);
    assert.deepEqual(pictures(h), []);
    assert.equal((await send(PNG)).status, 200);
    assert.equal(pictures(h).length, 1);
  } finally {
    close(h);
  }
});

test("closing after too many wrong PINs destroys an upload in progress", async () => {
  const h = await setup();
  try {
    const session = await openImport(h);
    const upload = await halfUpload(session);
    const wrong = session.pin === "111111" ? "222222" : "111111";
    for (let attempt = 0; attempt < WALLPAPER_LIMITS.MAX_PIN_FAILURES; attempt++) {
      await request(session.port, "POST", "/upload", { headers: pinHeaders(wrong), body: PNG });
    }
    await waitFor(() => upload.closed, 3000);
    assert.deepEqual(pictures(h), []);
  } finally {
    close(h);
  }
});

test("a secure download connects to the checked address and verifies the certificate for the host name", async () => {
  const original = https.request;
  const calls = [];
  https.request = (options) => {
    calls.push(options);
    const fake = { on: () => fake, abort: () => {}, end: () => {} };
    return fake;
  };
  const policy = localPolicy({ "pictures.example": ["93.184.215.14"] }, ["93.184.215.14"]);
  const h = await setup({ downloadPolicy: policy, downloadTimeoutMs: 200 });
  try {
    await fetchAddress(h, "https://pictures.example/a.jpg");
    const [sent] = calls;
    assert.equal(sent.host, "93.184.215.14");
    assert.equal(sent.servername, "pictures.example");
    assert.equal(sent.headers.Host, "pictures.example");
    assert.notEqual(sent.rejectUnauthorized, false, "certificate checks stay on");
    assert.equal(sent.checkServerIdentity, undefined);
  } finally {
    https.request = original;
    close(h);
  }
});

// ---- Fix round 3.5.2 (WI-007): requests, decode cost, own network, connection limits ----

const { countJpegScans, imageProblem } = loadTypeScript("launcher/src/shared/wallpaper/wallpaperFiles.ts");
const { createDownloadPolicy, interfaceAddresses } = loadTypeScript("launcher/src/service/wallpaperNetwork.ts");

// A start-of-scan segment followed by a little coded data.
const SCAN = Buffer.concat([segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([0x12, 0x34])]);
const scans = (count) => Buffer.concat(Array.from({ length: count }, () => SCAN));
const APNG = png(640, 360, chunk("acTL", Buffer.concat([uint32(2), uint32(0)])));

test("animated PNGs and JPEGs with too many scans are refused; ordinary pictures pass", () => {
  const { MAX_JPEG_SCANS } = WALLPAPER_LIMITS;
  assert.equal(imageProblem(PNG, "png"), null);
  assert.equal(imageProblem(png(640, 360, chunk("iCCP", Buffer.alloc(3000, 7))), "png"), null);
  assert.equal(imageProblem(JPEG, "jpg"), null);
  assert.equal(imageProblem(jpeg(frame(800, 600, 0xc2), scans(MAX_JPEG_SCANS)), "jpg"), null, "progressive");
  assert.equal(imageProblem(APNG, "png"), "animated image");
  assert.equal(imageProblem(png(640, 360).subarray(0, 40), "png"), "image data unreadable", "no IDAT");
  assert.equal(imageProblem(jpeg(frame(800, 600, 0xc2), scans(MAX_JPEG_SCANS + 1)), "jpg"), "too many JPEG scans");
  assert.equal(imageProblem(png(20000, 20000), "png"), "image resolution too large", "size rules still apply");
  // The count carries over between reads, so a segment split across two reads is still counted.
  const split = Buffer.concat([Buffer.from([0xff, 0xd8]), SCAN]);
  assert.equal(countJpegScans(split.subarray(3), countJpegScans(split.subarray(0, 3))).count, 1);
});

test("the scan count stops at the end of the picture and skips metadata (V-15)", () => {
  const { MAX_JPEG_SCANS } = WALLPAPER_LIMITS;
  const END = Buffer.from([0xff, 0xd9]);
  const markerLike = Buffer.alloc(4000, 0).fill(Buffer.from([0xff, 0xda]));
  // A motion photo: the video appended after the end of the picture is full of FF DA pairs.
  const motion = jpeg(frame(800, 600), scans(1), END, Buffer.alloc(6 * 1024 * 1024).fill(Buffer.from([0xff, 0xda, 7])));
  assert.equal(imageProblem(motion, "jpg"), null, "data after the picture");
  const metadata = jpeg(segment(0xe1, markerLike), segment(0xe2, markerLike), frame(800, 600), scans(1), END);
  assert.equal(imageProblem(metadata, "jpg"), null, "FF DA bytes inside metadata segments");
  assert.equal(imageProblem(jpeg(frame(800, 600, 0xc2), scans(MAX_JPEG_SCANS + 1), END), "jpg"), "too many JPEG scans");
  // Restart markers and stuffed bytes inside coded data are not scans; stray bytes between segments are skipped.
  const coded = Buffer.concat([segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([0xff, 0, 0xff, 0xd3, 9])]);
  assert.equal(countJpegScans(jpeg(frame(10, 10), coded, Buffer.from([1, 2]), coded, END)).count, 2);
});

test("a download refused at once is reported as failed, not as an unavailable service (V-16)", async () => {
  const h = await setup({});
  try {
    const reply = (await api(h, "POST", "download", { url: "http://example.com:8080/x" })).json;
    assert.equal(reply.download, null, "finished before the reply");
    assert.equal(typeof reply.request, "number");
    assert.equal(reply.errorRequest, reply.request);
    assert.equal(reply.lastError, "address not allowed");
    const view = followWallpaper(waitForRequest(null, reply.request), reply, undefined);
    assert.deepEqual(view, { apply: null, failed: true, wait: null });
  } finally {
    close(h);
  }
});

test("animated or many-scan pictures are refused on upload and download, and nothing is saved", async () => {
  const manyScans = jpeg(frame(800, 600, 0xc2), scans(WALLPAPER_LIMITS.MAX_JPEG_SCANS + 1));
  const origin = await serve(image(manyScans));
  const h = await setup();
  try {
    assert.equal((await fetchAddress(h, "http://127.0.0.1:" + origin.port + "/x")).lastError, "too many JPEG scans");
    const session = await openImport(h);
    const sent = await request(session.port, "POST", "/upload", { headers: pinHeaders(session.pin), body: APNG });
    assert.equal(sent.status, 415);
    assert.equal((await stateOf(h)).lastError, "animated image");
    assert.deepEqual(pictures(h), []);
  } finally {
    origin.stop();
    close(h);
  }
});

test("USB: scans hidden after the first megabyte are found in the copy, which is discarded", async () => {
  const late = jpeg(frame(800, 600, 0xc2), Buffer.alloc(WALLPAPER_LIMITS.HEADER_BYTES), scans(70));
  const drive = usbDrive(late, { stored: ["wallpaper-1.png"] });
  assert.deepEqual(await drive.copy(), [null, "too many JPEG scans"]);
  assert.deepEqual([...drive.files], ["wallpaper-1.png"]);
  assert.deepEqual(await usbDrive(APNG).copy(), [null, "animated image"]);
});

test("a new request never deletes the picture received for the previous one", async () => {
  const origin = await serve(image(JPEG));
  const h = await setup(undefined, { "wallpaper-1.png": PNG });
  try {
    const session = await openImport(h);
    await request(session.port, "POST", "/upload", { headers: pinHeaders(session.pin), body: PNG });
    const uploaded = (await stateOf(h)).received.file;
    // The user presses Download before the panel has applied the upload, so the request still keeps the old one.
    await fetchAddress(h, "http://127.0.0.1:" + origin.port + "/x", { keep: "wallpaper-1.png" });
    assert.ok(pictures(h).includes(uploaded), "the upload may be in use by now");
  } finally {
    origin.stop();
    close(h);
  }
});

test("each received picture names its request; an older request never takes the place of a newer one", async () => {
  let release;
  const origin = await serve((req, res) => (release = () => image(JPEG)(req, res)));
  const h = await setup(undefined, { "wallpaper-1.png": PNG });
  try {
    const download = (await api(h, "POST", "download", { url: "http://127.0.0.1:" + origin.port + "/x" })).json;
    assert.equal(typeof download.download, "number");
    assert.equal(download.busy, true);
    await waitFor(() => release);
    const session = await openImport(h);
    assert.ok(session.request > download.download);
    await request(session.port, "POST", "/upload", { headers: pinHeaders(session.pin), body: PNG });
    const uploaded = (await stateOf(h)).received;
    assert.equal(uploaded.request, session.request);
    release();
    const after = await settled(h);
    assert.deepEqual(after.received, uploaded, "the slow download does not replace the newer upload");
    // A new request does not hide the previous result: the panel may still need it.
    const next = (await api(h, "POST", "download", { url: "http://127.0.0.1:" + origin.port + "/y" })).json;
    assert.deepEqual(next.received, uploaded);
  } finally {
    origin.stop();
    close(h);
  }
});

test("the panel follows only its own requests and applies the latest result", () => {
  const idle = { download: null, errorRequest: null, import: null, received: null };
  const picture = (request, file) => ({ request, file, uri: "file:///data/" + file });
  const follow = (wait, state, saved = "wallpaper-1.png") => followWallpaper(wait, { ...idle, ...state }, saved);

  // A refused upload is reported, but the panel keeps waiting while that import is open (BUG-2).
  let step = follow(waitForRequest(null, 5), { import: { request: 5 }, errorRequest: 5 });
  assert.equal(step.failed, true);
  assert.equal(step.apply, null);
  assert.ok(step.wait);
  step = follow(step.wait, { received: picture(5, "wallpaper-9.png") });
  assert.deepEqual(step.apply, { file: "wallpaper-9.png", uri: "file:///data/wallpaper-9.png" });
  assert.equal(step.wait, null);

  // A download, then an import: the download's picture is applied, and the upload after it (V-11).
  step = follow(waitForRequest(waitForRequest(null, 1), 2), { import: { request: 2 }, received: picture(1, "d.jpg") });
  assert.equal(step.apply.file, "d.jpg");
  step = follow(step.wait, { import: { request: 2 }, received: picture(1, "d.jpg") }, "d.jpg");
  assert.equal(step.apply, null, "applied once");
  step = follow(step.wait, { received: picture(2, "u.png") }, "d.jpg");
  assert.equal(step.apply.file, "u.png");
  assert.equal(step.wait, null);

  // An upload received just before a new download starts is still applied (V-11, second case).
  step = follow(waitForRequest(waitForRequest(null, 1), 2), { download: 2, received: picture(1, "u.png") });
  assert.equal(step.apply.file, "u.png");
  assert.ok(step.wait, "still waiting for the download");

  // A download refused at once while an import is open: the failure is shown and the import is still followed (V-22).
  step = follow(waitForRequest(waitForRequest(null, 1), 2), { import: { request: 1 }, errorRequest: 2 });
  assert.equal(step.failed, true);
  assert.ok(step.wait, "still following the open import");
  step = follow(step.wait, { received: picture(1, "u.png") });
  assert.equal(step.apply.file, "u.png");
  assert.equal(step.wait, null);

  // Requests started before the panel waited are never applied, nor older ones after a newer result.
  assert.equal(follow(waitForRequest(null, 7), { import: { request: 7 }, received: picture(6, "x.jpg") }).apply, null);
  const applied = { first: 1, last: 2, applied: 2 };
  assert.equal(follow(applied, { import: { request: 2 }, received: picture(1, "old.jpg") }).apply, null);

  // The wait ends when its latest request stops without a picture; a failure is reported then.
  assert.deepEqual(follow(waitForRequest(null, 3), {}), { apply: null, failed: false, wait: null });
  assert.deepEqual(follow(waitForRequest(null, 3), { errorRequest: 3 }), { apply: null, failed: true, wait: null });
  assert.deepEqual(follow(null, { received: picture(3, "z.jpg") }), { apply: null, failed: false, wait: null });
});

test("downloads never reach the TV's own addresses or its home IPv6 network", async () => {
  const own = interfaceAddresses({
    lo: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
    wlan0: [
      { address: "192.168.1.77", family: "IPv4" },
      { address: "2a01:e0a:12:3400:1:2:3:4", family: "IPv6" },
      { address: "fe80::1%wlan0", family: 6 },
    ],
    eth0: [{ address: "81.56.10.20", family: 4 }],
  });
  const policy = createDownloadPolicy(() => own);
  for (const [address, family] of [
    ["2a01:e0a:12:3400::1", 6],
    ["2a01:0e0a:0012:3400:ffff::9", 6],
    ["81.56.10.20", 4],
    ["10.0.0.1", 4],
  ]) {
    assert.equal(policy.allowAddress(address, family), false, address);
  }
  for (const [address, family] of [
    ["2a01:e0a:12:3401::1", 6],
    ["2606:4700::6810:84e5", 6],
    ["81.56.10.21", 4],
  ]) {
    assert.equal(policy.allowAddress(address, family), true, address);
  }
  const broken = createDownloadPolicy(() => {
    throw new Error("no interface list");
  });
  assert.equal(broken.allowAddress("8.8.8.8", 4), true, "the public-address rule still applies alone");
  assert.equal(broken.allowAddress("10.0.0.1", 4), false);

  // A DNS answer inside the home prefix is refused before any connection, on port 80.
  const h = await setup({
    downloadPolicy: {
      ...policy,
      resolve: (name, done) => done(null, [{ address: "2a01:e0a:12:3400::99", family: 6 }]),
    },
  });
  try {
    assert.equal((await fetchAddress(h, "http://router.example/admin")).lastError, "address not allowed");
  } finally {
    close(h);
  }
});

test("one client cannot hold the import page: few connections each, and headers must arrive in time", async () => {
  const h = await setup({ downloadPolicy: localPolicy({}), headersTimeoutMs: 1500 });
  // A connection that starts a request and never finishes its headers.
  const trickle = (port) =>
    new Promise((resolve) => {
      const socket = net.connect(port, "127.0.0.1", () => {
        socket.write("GET / HTTP/1.1\r\n");
        resolve(socket);
      });
      socket.closed = false;
      socket.on("error", () => {});
      socket.on("close", () => (socket.closed = true));
    });
  try {
    const session = await openImport(h);
    const held = [];
    for (let index = 0; index < WALLPAPER_LIMITS.MAX_CONNECTIONS_PER_ADDRESS; index++) {
      held.push(await trickle(session.port));
    }
    const extra = await trickle(session.port);
    await waitFor(() => extra.closed, 700);
    assert.ok(
      held.every((socket) => !socket.closed),
      "the earlier connections are still open",
    );
    await waitFor(() => held.every((socket) => socket.closed), 4000);
    assert.equal((await request(session.port, "GET", "/")).status, 200, "the page answers again");
  } finally {
    close(h);
  }
});

// ---- Fix round 3.5.3 (WI-008) ----

const { createDiagnosticsPrivacy } = loadTypeScript("launcher/src/diagnostics/createDiagnosticsPrivacy.ts");
const diagnosticsSchema = require("../launcher/src/diagnostics/privacySchema.json");
const source = (file) => fs.readFileSync(path.join(__dirname, "../launcher/src", file), "utf8");
const literals = (text, pattern) => [...new Set(Array.from(text.matchAll(pattern), (match) => match[1]))];

test("every wallpaper event and its fixed reason keeps its name in the diagnostics filter (V-25)", () => {
  const service = source("service/createWallpaperService.ts");
  const rules = source("shared/wallpaper/wallpaperFiles.ts");
  const events = literals(service, /record\("(wallpaper\.[a-z_]+)"/g);
  assert.ok(events.length >= 4, "events found in the service");
  const video = source("shared/wallpaper/videoFiles.ts");
  const reasons = [
    ...literals(video, /"((?:video|unsupported video)[a-z ]*)"/g),
    ...literals(service, /(?:fail|finish|stopImport)\("([^"]+)"[,)]/g),
    ...literals(service, /reason: "([^"]+)"/g),
    ...literals(rules, /return "([a-z][^"]* [^"]+)";/g),
    ...literals(rules, /TOO_MANY_JPEG_SCANS = "([^"]+)"/g),
    "HTTP 404",
  ];
  assert.ok(reasons.includes("image resolution too large") && reasons.includes("superseded"), "reasons found");
  const privacy = createDiagnosticsPrivacy();
  // The service records under "watcher." when the wallpaper module cannot start.
  for (const event of [...events, "watcher.wallpaper"]) assert.equal(privacy.event(event), event);
  for (const reason of reasons) assert.deepEqual(privacy.details({ reason }), { reason }, reason);
});

test("saved pictures keep source, type and size in diagnostics and nothing else (V-25)", () => {
  const privacy = createDiagnosticsPrivacy();
  const saved = { image_source: "url", image_type: "png", bytes: 1234 };
  assert.deepEqual(privacy.details(saved), saved);
  const secret = "https://user.example/Private-Photo.png?pin=123456";
  assert.deepEqual(privacy.details({ image_source: secret, image_type: secret, bytes: secret }), {
    image_source: null,
    image_type: null,
    bytes: null,
  });
  assert.deepEqual(privacy.details({ reason: secret, url: secret, pin: "123456", file: secret }), {
    reason: "detail_omitted",
    file: "[unknown source]",
  });
  assert.equal(privacy.details({ reason: "HTTP 404 " + secret }).reason, "detail_omitted");
  assert.ok(diagnosticsSchema.events.includes("wallpaper.saved"));
});

test("the service describes a saved picture with fields that diagnostics keep (V-25)", async () => {
  const h = await setup();
  try {
    const session = await openImport(h);
    await request(session.port, "POST", "/upload", { headers: pinHeaders(session.pin), body: PNG });
    const [, data] = h.events.find(([event]) => event === "wallpaper.saved");
    assert.deepEqual(createDiagnosticsPrivacy().details(data), {
      image_source: "lan",
      image_type: "png",
      bytes: PNG.length,
    });
  } finally {
    close(h);
  }
});

const tryUpload = (session, body = PNG) =>
  request(session.port, "POST", "/upload", { headers: pinHeaders(session.pin), body }).then(
    (response) => response.status,
    () => "refused",
  );

test("an upload to an import older than a newer download is never accepted and left unused (V-17b)", async () => {
  const origin = await serve(image(JPEG));
  const h = await setup(undefined, { "wallpaper-1.png": PNG });
  try {
    const session = await openImport(h);
    const view = panel(h, "wallpaper-1.png");
    view.wait = waitForRequest(null, session.request);
    await view.start("download", { url: "http://127.0.0.1:" + origin.port + "/x" });
    await settled(h);
    await view.apply();
    assert.match(view.inUse, /\.jpg$/, "the download is applied");
    assert.notEqual(await tryUpload(session), 200);
    assert.equal((await stateOf(h)).import, null);
    assert.ok(h.events.some(([event, data]) => event === "wallpaper.import_closed" && data.reason === "superseded"));
    view.assertStored("after the refused upload");
  } finally {
    origin.stop();
    close(h);
  }
});

test("an upload in progress when a newer download is stored is never accepted (V-17b)", async () => {
  const origin = await serve(image(PNG));
  const h = await setup();
  try {
    const upload = await halfUpload(await openImport(h));
    await fetchAddress(h, "http://127.0.0.1:" + origin.port + "/x");
    await waitFor(() => upload.closed, 3000);
    assert.equal(upload.status, null);
    assert.equal(pictures(h).length, 1);
  } finally {
    origin.stop();
    close(h);
  }
});

test("a newer download that fails leaves the older import open (V-17b)", async () => {
  const origin = await serve(image(Buffer.from("not a picture")));
  const h = await setup();
  try {
    const session = await openImport(h);
    await fetchAddress(h, "http://127.0.0.1:" + origin.port + "/x");
    assert.equal(await tryUpload(session), 200);
  } finally {
    origin.stop();
    close(h);
  }
});

test("reset closes an open import, so no later upload brings a picture back (V-19)", async () => {
  const h = await setup(undefined, { "wallpaper-1.png": PNG });
  try {
    const session = await openImport(h);
    assert.equal((await api(h, "POST", "delete")).json.import, null);
    assert.notEqual(await tryUpload(session), 200);
    assert.deepEqual(pictures(h), []);
  } finally {
    close(h);
  }
});

test("USB: the copy is not read past the end of the picture (V-23)", async () => {
  const { HEADER_BYTES } = WALLPAPER_LIMITS;
  const trailer = Buffer.alloc(4 * HEADER_BYTES, 7);
  const motion = jpeg(frame(800, 600), scans(1), Buffer.from([0xff, 0xd9]), trailer);
  const drive = usbDrive(motion);
  const [copied] = await drive.copy();
  assert.ok(copied);
  assert.equal(drive.read.copy, HEADER_BYTES, "only the first part of the copy is read");
  // A picture that has not ended yet is still read on, and its later scans are counted.
  const late = jpeg(frame(800, 600, 0xc2), Buffer.alloc(HEADER_BYTES), scans(70), Buffer.from([0xff, 0xd9]), trailer);
  const longer = usbDrive(late);
  assert.deepEqual(await longer.copy(), [null, "too many JPEG scans"]);
  assert.equal(longer.read.copy, 2 * HEADER_BYTES);
});

test("one stored picture can be deleted directly; other files are never touched (V-26)", () => {
  const drive = usbDrive(JPEG, { stored: ["wallpaper-1.png", "wallpaper-2.jpg", "wallpaper-key"] });
  drive.platform.removeFile("wallpaper-2.jpg");
  drive.platform.removeFile("wallpaper-key");
  assert.deepEqual([...drive.files], ["wallpaper-1.png", "wallpaper-key"]);
});

// ---- Fix round 3.5.4 (WI-009) ----

test("USB: a copy never deletes a picture stored while it was running (V-32)", async () => {
  // For example: reset, then a new download, while a large USB file was still being copied.
  const newer = "wallpaper-9999999999999.png";
  const drive = usbDrive(JPEG, { stored: ["wallpaper-1.png"], storedDuringCopy: [newer] });
  const [copied] = await drive.copy();
  assert.deepEqual([...drive.files].sort(), [copied.file, newer].sort());
});

// ---- Fix round 3.5.5 (WI-010) ----

test("a typed host and port without a scheme gets https; other schemes stay refused (V-40)", () => {
  for (const [typed, expected] of [
    ["example.com:8080", "https://example.com:8080"],
    // V-46: port 80 also gets https. This records current behaviour; changing it is a separate decision.
    ["example.com:80", "https://example.com:80"],
    ["images.example.com:443/a.jpg", "https://images.example.com:443/a.jpg"],
    ["  a.example.:80?x#y  ", "https://a.example.:80?x#y"],
  ]) {
    assert.equal(normalizeImageUrl(typed), expected, typed);
  }
  for (const bad of [
    "javascript:1",
    "javascript:alert(1)",
    "data:text/html,x",
    "mailto:someone@example.com",
    "tel:123",
    "file:/etc/passwd",
    "view-source:http://a.example/",
    "ftp://a.example:21/x",
    "localhost:8080",
    "example.com:",
    "example.com:abc",
    "example.com:80abc",
    "example.com:80@a.example/",
    "example.com:99999",
    "example.com:0",
  ]) {
    assert.equal(normalizeImageUrl(bad), null, bad);
  }
});

const BACKUP = '{"format":"aerotizen-backup","name":"\u00e9 \u{1F3AC}"}';
const loopback = (h, action, body) => request(h.port, "POST", "/wallpaper/" + action + "?k=" + h.key, { body });
const lan = (session, method, pathname, options) => request(session.port, method, pathname, options);

test("backup download: needs the loopback key to open and the PIN to read, once", async () => {
  const h = await setup();
  try {
    const refused = await request(h.port, "POST", "/wallpaper/backup/send?k=" + "0".repeat(32), { body: BACKUP });
    assert.equal(refused.status, 403);
    assert.equal((await loopback(h, "backup/send")).status, 413, "no empty backup");
    assert.equal(
      (await loopback(h, "backup/send", Buffer.alloc(WALLPAPER_LIMITS.MAX_BACKUP_BYTES + 1))).status || 0,
      413,
    );
    const session = (await loopback(h, "backup/send", BACKUP)).json.import;
    assert.equal(session.kind, "backup-send");
    const page = await lan(session, "GET", "/");
    assert.equal(page.status, 200);
    assert.match(page.text, /Not encrypted/);
    assert.doesNotMatch(page.text, /aerotizen-backup"|\u{1F3AC}/u, "the page alone gives nothing away");
    assert.equal((await lan(session, "POST", "/backup")).status, 400, "another web page cannot send these headers");
    const wrong = await lan(session, "POST", "/backup", {
      headers: pinHeaders(session.pin === "000000" ? "111111" : "000000"),
    });
    assert.equal(wrong.status, 403);
    assert.doesNotMatch(wrong.text, /aerotizen-backup/);
    assert.equal((await lan(session, "POST", "/upload", { headers: pinHeaders(session.pin), body: PNG })).status, 404);
    const sent = await lan(session, "POST", "/backup", { headers: pinHeaders(session.pin) });
    assert.equal(sent.status, 200);
    assert.equal(sent.text, BACKUP);
    const after = (await request(h.port, "GET", "/wallpaper/state?k=" + h.key)).json;
    assert.equal(after.import, null, "one download closes the page");
    await assert.rejects(lan(session, "POST", "/backup", { headers: pinHeaders(session.pin) }));
    assert.deepEqual(
      fs.readdirSync(h.folder).filter((name) => name !== "wallpaper-key"),
      [],
      "nothing on disk",
    );
  } finally {
    close(h);
  }
});

test("backup download closes after too many wrong PINs without giving the file", async () => {
  const h = await setup();
  try {
    const session = (await loopback(h, "backup/send", BACKUP)).json.import;
    const wrong = session.pin === "000000" ? "111111" : "000000";
    for (let attempt = 0; attempt < WALLPAPER_LIMITS.MAX_PIN_FAILURES; attempt++) {
      assert.equal((await lan(session, "POST", "/backup", { headers: pinHeaders(wrong) })).status, 403);
    }
    const state = (await request(h.port, "GET", "/wallpaper/state?k=" + h.key)).json;
    assert.equal(state.import, null);
  } finally {
    close(h);
  }
});

test("backup upload: one file kept in memory until the launcher clears it", async () => {
  const h = await setup();
  try {
    const session = (await loopback(h, "backup/receive")).json.import;
    assert.equal(session.kind, "backup-receive");
    assert.equal((await lan(session, "POST", "/backup", { headers: pinHeaders(session.pin) })).status, 404);
    const large = await lan(session, "POST", "/upload", {
      headers: pinHeaders(session.pin),
      body: Buffer.alloc(WALLPAPER_LIMITS.MAX_BACKUP_BYTES + 1, 32),
    }).catch(() => null);
    assert.notEqual(large && large.status, 200);
    let state = (await request(h.port, "GET", "/wallpaper/state?k=" + h.key)).json;
    assert.equal("backup" in state, false);
    assert.equal(state.import.request, session.request, "a refused file leaves the page open");
    const sent = await lan(session, "POST", "/upload", { headers: pinHeaders(session.pin), body: BACKUP });
    assert.equal(sent.status, 200);
    state = (await request(h.port, "GET", "/wallpaper/state?k=" + h.key)).json;
    assert.deepEqual(state.backup, { request: session.request, text: BACKUP });
    assert.equal(state.import, null);
    assert.equal(state.received, null, "never taken for a picture");
    assert.equal("backup" in (await loopback(h, "import/stop")).json, false);
    assert.deepEqual(
      fs.readdirSync(h.folder).filter((name) => name !== "wallpaper-key"),
      [],
      "nothing on disk",
    );
  } finally {
    close(h);
  }
});

test("a picture download that finishes never closes an open backup page", async () => {
  let release;
  const images = http.createServer((req, res) => {
    release = () => res.end(PNG);
  });
  await new Promise((resolve) => images.listen(0, "127.0.0.1", resolve));
  const h = await setup({ downloadPolicy: localPolicy({}) });
  try {
    const address = encodeURIComponent("http://127.0.0.1:" + images.address().port + "/a.png");
    // The page is opened first: it has the older request number, which a finished download used to close.
    const session = (await loopback(h, "backup/receive")).json.import;
    await request(h.port, "POST", "/wallpaper/download?k=" + h.key + "&url=" + address);
    await waitFor(() => release);
    release();
    const state = await waitFor(async () => {
      const next = (await request(h.port, "GET", "/wallpaper/state?k=" + h.key)).json;
      return !next.busy && next.received ? next : null;
    });
    assert.equal(state.import && state.import.request, session.request);
  } finally {
    close(h);
    images.close();
  }
});

test("a video is imported like a picture; an unsupported one is refused and the page stays open", async () => {
  const h = await setup(undefined, { "wallpaper-1.png": PNG });
  try {
    const session = await openImport(h);
    assert.equal(await tryUpload(session, mp4({ width: 3840, height: 2160 })), 415);
    assert.equal(await tryUpload(session, mp4()), 200);
    const state = (await request(h.port, "GET", "/wallpaper/state?k=" + h.key)).json;
    assert.match(state.current.file, /^wallpaper-\d+\.mp4$/);
    assert.deepEqual(fs.readFileSync(path.join(h.folder, state.current.file)), mp4());
    assert.equal(state.import, null);
    const [, data] = h.events.find(([event]) => event === "wallpaper.saved");
    assert.equal(createDiagnosticsPrivacy().details(data).image_type, "mp4");
  } finally {
    close(h);
  }
});

test("USB: a video whose index is at its end is checked without reading the picture data", async () => {
  const media = 2 * WALLPAPER_LIMITS.HEADER_BYTES;
  const drive = usbDrive(mp4({ media }));
  const [copied] = await drive.copy();
  assert.match(copied.file, /^wallpaper-[0-9]+\.mp4$/);
  assert.ok(drive.read.copy < media, "read " + drive.read.copy);
  const [refused, problem] = await usbDrive(mp4({ codec: "hvc1" })).copy();
  assert.deepEqual([refused, problem], [null, "unsupported video"]);
});

const iconState = async (h) => (await request(h.port, "GET", "/wallpaper/state?k=" + h.key)).json;

test("app icon upload: small pictures only; no wallpaper or earlier icon is deleted", async () => {
  const h = await setup(undefined, { "wallpaper-1.png": PNG, "icon-1.png": png(64, 64) });
  try {
    const refused = await request(h.port, "POST", "/wallpaper/icon/receive?k=" + "0".repeat(32));
    assert.equal(refused.status, 403);
    const session = (await loopback(h, "icon/receive")).json.import;
    assert.equal(session.kind, "icon");
    await waitFor(async () => (await request(session.port, "GET", "/").catch(() => ({}))).status === 200);
    const large = Buffer.concat([png(64, 64), Buffer.alloc(ICON_LIMITS.MAX_BYTES)]);
    assert.notEqual(await tryUpload(session, large), 200);
    for (const body of [png(2048, 16), png(64, 64, chunk("acTL", Buffer.alloc(8))), mp4(), Buffer.from("<svg/>")]) {
      assert.equal(await tryUpload(session, body), 415);
    }
    assert.equal((await iconState(h)).icon, undefined);
    const picture = png(512, 512);
    assert.equal(await tryUpload(session, picture), 200);
    const state = await iconState(h);
    assert.equal(state.import, null, "one picture");
    assert.equal(state.icon.request, session.request);
    assert.match(state.icon.file, /^icon-\d+\.png$/);
    assert.deepEqual(fs.readFileSync(path.join(h.folder, state.icon.file)), picture);
    assert.equal(state.icon.uri, "file://" + h.folder + "/" + state.icon.file);
    assert.equal(state.current.file, "wallpaper-1.png", "an icon is never a wallpaper");
    assert.equal(state.received, null);
    assert.ok(fs.existsSync(path.join(h.folder, "icon-1.png")));
    assert.equal((await loopback(h, "import/stop")).json.icon, undefined, "cleared when taken");
  } finally {
    close(h);
  }
});

test("deleting the wallpaper leaves app icons; unfinished icon files are removed at start", async () => {
  const h = await setup(undefined, { "wallpaper-1.png": PNG, "icon-2.png": PNG, "icon-3.jpg.part": JPEG });
  try {
    assert.equal(fs.existsSync(path.join(h.folder, "icon-3.jpg.part")), false);
    await loopback(h, "delete");
    assert.deepEqual(fs.readdirSync(h.folder).sort(), ["icon-2.png", "wallpaper-key"]);
  } finally {
    close(h);
  }
});

test("USB: an icon is checked whole and copied beside everything already stored", async () => {
  const stored = ["wallpaper-1.png", "icon-1.png", "wallpaper-key"];
  const drive = usbDrive(png(256, 256), { stored });
  const copy = () =>
    new Promise((resolve) => drive.platform.copyIconFromUsb({ name: "a", path: "usb/a" }, (...r) => resolve(r)));
  const [copied] = await copy();
  assert.match(copied.file, /^icon-[0-9]+\.png$/);
  assert.deepEqual([...drive.files].sort(), [...stored, copied.file].sort());
  for (const data of [png(2048, 2048), mp4(), Buffer.concat([png(8, 8), Buffer.alloc(ICON_LIMITS.MAX_BYTES)])]) {
    const other = usbDrive(data);
    const result = await new Promise((resolve) =>
      other.platform.copyIconFromUsb({ name: "a", path: "usb/a" }, (...r) => resolve(r)),
    );
    assert.equal(result[0], null);
    assert.deepEqual(other.log, []);
  }
});

test("removing icons never touches wallpapers or the key; one file is removed only if it is the app's own", async () => {
  const stored = ["icon-1.png", "icon-2.jpg", "icon-3.png.part", "wallpaper-1.png", "wallpaper-key", "icon-x.png"];
  const drive = usbDrive(JPEG, { stored });
  drive.platform.removeFile("icon-1.png");
  drive.platform.removeFile("wallpaper-key");
  drive.platform.removeFile("icon-x.png");
  assert.deepEqual([...drive.files].sort(), stored.slice(1).sort());
  drive.platform.removeIcons();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([...drive.files].sort(), ["icon-x.png", "wallpaper-1.png", "wallpaper-key"]);
});
