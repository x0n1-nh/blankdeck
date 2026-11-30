// Q65B fork: personal wallpapers, handled by the on-TV service (Node runtime, outside the page CSP).
// - Images are stored only in the app's private folder (wgt-private) and survive restarts and updates.
// - Download from a URL: the service fetches it (public http/https destinations only, size, type and
//   dimensions checked), the page never connects out.
// - Import from a phone or computer: a temporary upload page on the local network, PIN protected, not
//   encrypted. It accepts one image and closes then, after 10 minutes, or after repeated wrong PINs.
//   Closing destroys the open connections. Nothing listens otherwise.
// - The same temporary page, one use, also sends a settings backup to a phone or computer, or receives one. The
//   service keeps it in memory only; the launcher validates a received file before applying it.
//   Each client address may hold only a few
//   connections, and each connection must send its request headers in time.
// - Every download and import is a numbered request. The picture stored for it carries that number, so the
//   launcher applies only results of requests it started.
// - Loopback routes require the key stored in the private folder, so other TV apps cannot drive them.
import * as crypto from "crypto";
import * as fs from "fs";
import * as http from "http";
import * as https from "https";
import * as net from "net";
import * as urls from "url";

import type { DiagnosticsStorageHost } from "../diagnostics/service/openDiagnosticsStore";
import { ICON_LIMITS, iconFileName, iconProblem, OWN_ICON_FILE } from "../shared/wallpaper/iconFiles";
import { videoProblem } from "../shared/wallpaper/videoFiles";
import {
  detectImageType,
  imageProblem,
  normalizeImageUrl,
  OWN_WALLPAPER_FILE,
  PARTIAL_SUFFIX,
  PARTIAL_WALLPAPER_FILE,
  samePin,
  WALLPAPER_KEY_FILE,
  WALLPAPER_LIMITS,
  WALLPAPER_NAME,
  wallpaperFileName,
} from "../shared/wallpaper/wallpaperFiles";

import { type DownloadPolicy, PUBLIC_DOWNLOAD_POLICY, type ResolvedAddress } from "./wallpaperNetwork";

const PRIVATE_DIRECTORY = "wgt-private";
const FILE_URI_PREFIX = "file://";
const PRIVATE_FILE_MODE = 0o600;
const PIN_DIGITS = 6;
const KEY_DIGITS = 32;
// Bytes from 250 up are skipped so that every decimal digit stays equally likely.
const UNBIASED_BYTE_LIMIT = 250;
const UPLOAD_CONTENT_TYPE = "application/octet-stream";
const SECURE_PROTOCOL = "https:";
const WEB_SCHEME = /^https?:/i;
// A browser reaching the upload page by the TV's address. A host name would mean DNS rebinding.
const UPLOAD_HOST = new RegExp("^(?:[0-9]{1,3}\\.){3}[0-9]{1,3}(?::[0-9]{1,5})?$");

// Overrides for tests; the service runs with the defaults.
export interface WallpaperServiceOptions {
  readonly downloadPolicy?: DownloadPolicy;
  readonly downloadTimeoutMs?: number;
  readonly headersTimeoutMs?: number;
  readonly importTtlMs?: number;
}

type Query = Record<string, string | string[] | undefined>;
interface Current {
  readonly at: number;
  readonly file: string;
  readonly size: number;
  readonly uri: string;
}
interface Received extends Current {
  readonly request: number;
}
interface Connection {
  // Until the request headers have arrived.
  readonly deadline: ReturnType<typeof setTimeout>;
  readonly socket: net.Socket;
}
type ImportKind = "picture" | "icon" | "backup-send" | "backup-receive";
interface ImportSession {
  readonly connections: Connection[];
  readonly expiresAt: number;
  failures: number;
  readonly kind: ImportKind;
  readonly pin: string;
  readonly port: number;
  // The pictures that the received one replaces: see replaceableBy().
  readonly replaces: readonly string[];
  readonly request: number;
  server: http.Server;
  timer: ReturnType<typeof setTimeout>;
  uploading: boolean;
}
interface DownloadJob {
  done: boolean;
  request: http.ClientRequest | null;
}

// Fails when the TV has no secure random source: a guessable PIN or key must never be used.
const randomDigits = (count: number) => {
  let value = "";
  while (value.length < count) {
    const bytes = crypto.randomBytes(count);
    for (let index = 0; index < bytes.length && value.length < count; index++) {
      if (bytes[index] < UNBIASED_BYTE_LIMIT) {
        value += String(bytes[index] % 10);
      }
    }
  }
  return value;
};

const uploadPagePolicy = (nonce: string) =>
  "default-src 'none'; script-src 'nonce-" +
  nonce +
  "'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const UPLOAD_PAGE = (expiresAt: number, nonce: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>BlankDeck wallpaper</title>
<style>body{font:17px system-ui,sans-serif;max-width:32rem;margin:2rem auto;padding:0 1rem;background:#0b0d12;color:#eef}
input,button{font:inherit;width:100%;margin:.5rem 0;padding:.7rem;border-radius:.6rem;border:1px solid #445;background:#151923;color:#eef}
button{background:#3b6cf6;border:0;font-weight:600}#s{min-height:1.5rem}</style></head>
<body><h1>Send a TV wallpaper</h1>
<p>Choose a photo (JPEG or PNG, at most 50 megapixels) or a video (MP4 H.264, at most 1080p and 30 fps), up to 32 MB, then enter the PIN shown on the TV.</p>
<p><small>Not encrypted: others on this network could read the PIN and the file. Use only a network you trust.</small></p>
<input id="f" type="file" accept="image/jpeg,image/png,video/mp4">
<input id="p" inputmode="numeric" autocomplete="one-time-code" placeholder="PIN">
<button id="b">Send to TV</button><p id="s"></p>
<p><small>This page closes at ${new Date(expiresAt).toTimeString().slice(0, 5)} or after one use.</small></p>
<script nonce="${nonce}">
document.getElementById("b").onclick=function(){var f=document.getElementById("f").files[0],s=document.getElementById("s");
if(!f){s.textContent="Choose a file first.";return}s.textContent="Sending…";
fetch("/upload",{method:"POST",headers:{"X-PIN":document.getElementById("p").value.trim(),"Content-Type":"application/octet-stream"},body:f})
.then(function(r){return r.json().then(function(j){s.textContent=r.ok?"Sent. The file is on the TV.":(j.error||"Error")})})
.catch(function(){s.textContent="The TV did not answer. The page may have closed."})};
</script></body></html>`;

const BACKUP_FILE_NAME = "blankdeck-backup.json";
// English pages for a phone or computer, served by the service, which has no translator (as the picture page).
/* eslint-disable launcher-i18n/translated-copy */
const sendFileScript = (sent: string) =>
  'var f=document.getElementById("f").files[0];if(!f){s.textContent="Choose a file first.";return}' +
  'fetch("/upload",{method:"POST",headers:headers,body:f})' +
  '.then(function(r){return r.json().then(function(j){s.textContent=r.ok?"' +
  sent +
  '":j.error})})';
const TRANSFER_PAGES = {
  icon: {
    title: "Send a TV app icon",
    text:
      "Choose a PNG or JPEG picture of at most 1024 \u00d7 1024 pixels and 1 MB, then enter the PIN shown on the TV. " +
      "Use only pictures you have the right to use.",
    input: '<input id="f" type="file" accept="image/jpeg,image/png">',
    action: "Send to TV",
    script: sendFileScript("Sent. The TV is using it."),
  },
  "backup-send": {
    title: "Save a TV backup",
    text: "Enter the PIN shown on the TV to download your launcher settings. The file includes your web link addresses.",
    input: "",
    action: "Download backup",
    script:
      'fetch("/backup",{method:"POST",headers:headers})' +
      ".then(function(r){if(!r.ok)return r.json().then(function(j){s.textContent=j.error});" +
      'return r.blob().then(function(blob){var a=document.createElement("a");a.href=URL.createObjectURL(blob);' +
      'a.download="' +
      BACKUP_FILE_NAME +
      '";document.body.appendChild(a);a.click();' +
      's.textContent="Downloaded. Check the file was saved."})})',
  },
  "backup-receive": {
    title: "Restore a TV backup",
    text: "Choose a backup file, then enter the PIN shown on the TV. You confirm on the TV before anything changes.",
    input: '<input id="f" type="file" accept=".json,application/json">',
    action: "Send to TV",
    script: sendFileScript("Sent. Confirm on the TV."),
  },
} as const;
/* eslint-enable launcher-i18n/translated-copy */

const transferPage = (kind: keyof typeof TRANSFER_PAGES, expiresAt: number, nonce: string) => {
  const page = TRANSFER_PAGES[kind];
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${page.title}</title>
<style>body{font:17px system-ui,sans-serif;max-width:32rem;margin:2rem auto;padding:0 1rem;background:#0b0d12;color:#eef}
input,button{font:inherit;width:100%;margin:.5rem 0;padding:.7rem;border-radius:.6rem;border:1px solid #445;background:#151923;color:#eef}
button{background:#3b6cf6;border:0;font-weight:600}#s{min-height:1.5rem}</style></head>
<body><h1>${page.title}</h1>
<p>${page.text}</p>
<p><small>Not encrypted: others on this network could read the PIN and the file. Use only a network you trust.</small></p>
${page.input}
<input id="p" inputmode="numeric" autocomplete="one-time-code" placeholder="PIN">
<button id="b">${page.action}</button><p id="s"></p>
<p><small>This page closes at ${new Date(expiresAt).toTimeString().slice(0, 5)} or after one use.</small></p>
<script nonce="${nonce}">
document.getElementById("b").onclick=function(){var s=document.getElementById("s");
var headers={"X-PIN":document.getElementById("p").value.trim(),"Content-Type":"application/octet-stream"};
${page.script}
.catch(function(){s.textContent="The TV did not answer. The page may have closed."})};
</script></body></html>`;
};

const readBody = (req: http.IncomingMessage, limit: number, done: (error: string | null, body?: Buffer) => void) => {
  const chunks: Buffer[] = [];
  let size = 0;
  let finished = false;
  const finish = (error: string | null, body?: Buffer) => {
    if (!finished) {
      finished = true;
      done(error, body);
    }
  };
  req.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size > limit) {
      finish("too large");
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  // Older Node versions can emit "end" after a broken connection: check that the body is whole.
  req.on("end", () => {
    const declared = req.headers["content-length"];
    if (declared !== undefined && Number(declared) !== size) {
      finish("incomplete");
      return;
    }
    finish(null, Buffer.concat(chunks, size));
  });
  req.on("aborted", () => finish("incomplete"));
  req.on("error", () => finish("request failed"));
};

const createWallpaperService = (
  host: DiagnosticsStorageHost | null,
  record: (event: string, data: Record<string, unknown>) => void,
  options: WallpaperServiceOptions = {},
) => {
  const policy = options.downloadPolicy || PUBLIC_DOWNLOAD_POLICY;
  const downloadTimeoutMs = options.downloadTimeoutMs || WALLPAPER_LIMITS.DOWNLOAD_TIMEOUT_MS;
  const importTtlMs = options.importTtlMs || WALLPAPER_LIMITS.IMPORT_TTL_MS;
  const headersTimeoutMs = options.headersTimeoutMs || WALLPAPER_LIMITS.HEADERS_TIMEOUT_MS;
  let folder: string | null = null;
  let key = "";
  let session: ImportSession | null = null;
  // The request number of the running download.
  let downloading: number | null = null;
  let lastError: string | null = null;
  let errorRequest: number | null = null;
  let lastAt = 0;
  // Starts from the clock, so that numbers keep growing when the service restarts while the launcher is open.
  let lastRequest = Date.now();
  // The picture stored for the newest request that stored one. The launcher applies it only for its own requests.
  let received: Received | null = null;
  let cancelDownload: (() => void) | null = null;
  // A settings backup received from a phone or computer, until the launcher takes it. Never written to disk.
  let backup: { readonly request: number; readonly text: string } | null = null;
  // An app icon received from a phone or computer, until the launcher takes it.
  let icon: { readonly file: string; readonly request: number; readonly uri: string } | null = null;
  // What a transfer delivered is dropped whenever another one starts or this one is cancelled.
  const dropDelivered = () => {
    backup = null;
    icon = null;
  };

  const nextRequest = () => {
    lastRequest += 1;
    return lastRequest;
  };
  const fail = (reason: string, request: number | null) => {
    lastError = reason;
    errorRequest = request;
    record("wallpaper.failed", { reason });
  };
  const fileNumber = (name: string) => Number(OWN_WALLPAPER_FILE.exec(name)?.[1]);
  const listOwn = () =>
    folder
      ? fs
          .readdirSync(folder)
          .filter((name) => OWN_WALLPAPER_FILE.test(name))
          .sort((left, right) => fileNumber(right) - fileNumber(left))
      : [];
  const unlink = (name: string) => {
    try {
      fs.unlinkSync(folder + "/" + name);
    } catch {
      /* Already gone, or replaced on the next save. */
    }
  };
  const removePartials = () => {
    if (folder) {
      fs.readdirSync(folder)
        .filter(
          (name) => PARTIAL_WALLPAPER_FILE.test(name) || (OWN_ICON_FILE.test(name) && name.endsWith(PARTIAL_SUFFIX)),
        )
        .forEach(unlink);
    }
  };
  const describe = (file: string): Current => {
    const stat = fs.statSync(folder + "/" + file);
    return { file, uri: FILE_URI_PREFIX + folder + "/" + file, size: stat.size, at: stat.mtime.getTime() };
  };
  const current = (): Current | null => {
    const [file] = listOwn().filter((name) => WALLPAPER_NAME.test(name));
    return file && folder ? describe(file) : null;
  };
  // Decided when a request starts: everything stored then except the picture in use and the picture received
  // for the previous request, which the launcher may be applying at this moment. A picture stored later may
  // have been applied meanwhile too, so that request never deletes it.
  const replaceableBy = (keep: string | null) =>
    listOwn().filter((name) => name !== keep && (!received || name !== received.file));
  const writeAtomically = (file: string, body: Buffer) => {
    const path = folder + "/" + file;
    const temporary = path + PARTIAL_SUFFIX;
    try {
      const descriptor = fs.openSync(temporary, "w", PRIVATE_FILE_MODE);
      try {
        fs.writeSync(descriptor, body, 0, body.length, 0);
        fs.fsyncSync(descriptor);
      } finally {
        fs.closeSync(descriptor);
      }
      fs.renameSync(temporary, path);
      return true;
    } catch (error) {
      try {
        fs.unlinkSync(temporary);
      } catch {
        /* Nothing was written. */
      }
      return false;
    }
  };
  // An icon deletes nothing: the launcher removes the icons that no app uses any more.
  const saveIcon = (body: Buffer, request: number) => {
    const type = detectImageType(body);
    if (!folder || !type || type === "mp4") {
      fail(folder ? "not a JPEG or PNG image" : "storage unavailable", request);
      return false;
    }
    const problem = iconProblem(body, type, body.length);
    if (problem) {
      fail(problem, request);
      return false;
    }
    lastAt = Math.max(Date.now(), lastAt + 1);
    const file = iconFileName(type, lastAt);
    if (!writeAtomically(file, body)) {
      fail("write failed", request);
      return false;
    }
    icon = { request, file, uri: FILE_URI_PREFIX + folder + "/" + file };
    record("wallpaper.saved", { image_source: "lan", image_type: type, bytes: body.length });
    return true;
  };
  // Validate, write atomically, then delete the pictures that this one replaces.
  const save = (body: Buffer, source: string, replaces: readonly string[], request: number): Received | null => {
    if (!folder) {
      fail("storage unavailable", request);
      return null;
    }
    if (!body.length || body.length > WALLPAPER_LIMITS.MAX_BYTES) {
      fail("size", request);
      return null;
    }
    const type = detectImageType(body);
    if (!type) {
      fail("not a JPEG or PNG image", request);
      return null;
    }
    const problem =
      type === "mp4"
        ? videoProblem((offset, length) => body.slice(offset, offset + length), body.length)
        : imageProblem(body, type);
    if (problem) {
      fail(problem, request);
      return null;
    }
    const [newest] = listOwn();
    const file = wallpaperFileName(type, Math.max(Date.now(), lastAt + 1, newest ? fileNumber(newest) + 1 : 0));
    lastAt = fileNumber(file);
    if (!writeAtomically(file, body)) {
      fail("write failed", request);
      return null;
    }
    replaces.forEach(unlink);
    const stored: Received = { ...describe(file), request };
    // A slow older request must not take the place of a newer result.
    if (!received || request >= received.request) {
      received = stored;
    }
    if (errorRequest === null || request >= errorRequest) {
      lastError = null;
      errorRequest = null;
    }
    record("wallpaper.saved", { image_source: source, image_type: type, bytes: body.length });
    return stored;
  };
  const remove = () => {
    received = null;
    listOwn().forEach(unlink);
    removePartials();
  };

  // One job per download, redirects included. Every path ends in finish(), which frees the service:
  // addresses and redirects come from other machines and must never raise an uncaught error.
  const download = (address: string, keep: string | null, request: number) => {
    const job: DownloadJob = { done: false, request: null };
    let replaces: readonly string[] = [];
    const abortRequest = () => {
      const request = job.request;
      job.request = null;
      try {
        request?.abort();
      } catch {
        /* The connection is already closed. */
      }
    };
    const finish = (error: string | null, body?: Buffer) => {
      if (job.done) {
        return;
      }
      job.done = true;
      clearTimeout(timer);
      abortRequest();
      cancelDownload = null;
      downloading = null;
      try {
        if (error || !body) {
          fail(error || "download failed", request);
        } else if (save(body, "url", replaces, request) && session?.kind === "picture" && session.request < request) {
          // The older import can no longer deliver: its picture would be stored, but never applied.
          stopImport("superseded");
        }
      } catch {
        fail("download failed", request);
      }
    };
    const guard = (step: () => void) => {
      try {
        step();
      } catch {
        finish("download failed");
      }
    };
    const timer = setTimeout(() => finish("timeout"), downloadTimeoutMs);
    cancelDownload = () => finish("cancelled");

    const receive = (url: string, redirects: number, response: http.IncomingMessage) => {
      const status = response.statusCode || 0;
      const location = response.headers.location;
      if (status >= 300 && status < 400 && location) {
        abortRequest();
        if (redirects >= WALLPAPER_LIMITS.MAX_REDIRECTS) {
          finish("too many redirects");
          return;
        }
        const target = urls.resolve(url, location);
        // A redirect is not typed: without http(s) it names another scheme, never a host and port.
        const next = WEB_SCHEME.test(target) ? normalizeImageUrl(target) : null;
        if (!next) {
          finish("invalid address");
        } else if (url.indexOf(SECURE_PROTOCOL) === 0 && next.indexOf(SECURE_PROTOCOL) !== 0) {
          finish("address not allowed");
        } else {
          visit(next, redirects + 1);
        }
        return;
      }
      if (status !== 200) {
        finish("HTTP " + status);
        return;
      }
      if (Number(response.headers["content-length"] || 0) > WALLPAPER_LIMITS.MAX_BYTES) {
        finish("size");
        return;
      }
      readBody(response, WALLPAPER_LIMITS.MAX_BYTES, finish);
    };

    // Connect to the address that was checked, so that a second DNS answer cannot change the target.
    // The host name still goes in the Host header and, for https, in certificate verification.
    const connect = (url: string, redirects: number, target: urls.UrlWithStringQuery, ip: ResolvedAddress) => {
      const secure = target.protocol === SECURE_PROTOCOL;
      const settings: https.RequestOptions = {
        protocol: target.protocol,
        host: ip.address,
        port: Number(target.port) || (secure ? 443 : 80),
        path: target.path || "/",
        agent: false,
        // Many image hosts refuse requests without a User-Agent. Generic, no personal data.
        headers: {
          Accept: "image/jpeg,image/png,video/mp4",
          Host: target.host || "",
          "User-Agent": "BlankDeck-TV (wallpaper download)",
        },
      };
      if (secure && target.hostname && !net.isIP(target.hostname)) {
        settings.servername = target.hostname;
      }
      const request = (secure ? https : http).request(settings, (response) => {
        if (job.request === request) {
          guard(() => receive(url, redirects, response));
        }
      });
      job.request = request;
      request.on("error", () => {
        if (job.request === request) {
          finish("network error");
        }
      });
      request.end();
    };

    const visit = (url: string, redirects: number) => {
      const target = urls.parse(url);
      const hostname = target.hostname;
      const port = Number(target.port) || (target.protocol === SECURE_PROTOCOL ? 443 : 80);
      if (!hostname || !policy.allowPort(port)) {
        finish("address not allowed");
        return;
      }
      policy.resolve(hostname, (error, addresses) =>
        guard(() => {
          if (job.done) {
            return;
          }
          if (error || !addresses.length) {
            finish("network error");
            return;
          }
          // One private answer is enough to refuse the name.
          if (!addresses.every((item) => policy.allowAddress(item.address, item.family))) {
            finish("address not allowed");
            return;
          }
          const [ipv4] = addresses.filter((item) => item.family === 4);
          connect(url, redirects, target, ipv4 || addresses[0]);
        }),
      );
    };

    guard(() => {
      replaces = replaceableBy(keep);
      const url = normalizeImageUrl(address);
      if (!url) {
        finish("invalid address");
        return;
      }
      visit(url, 0);
    });
  };

  // Closing the server only stops new connections, so the open ones are destroyed too. The one being
  // answered gets a short grace period to receive its reply.
  const stopImport = (reason: string, answering?: net.Socket) => {
    if (!session) {
      return;
    }
    const closing = session;
    session = null;
    clearTimeout(closing.timer);
    closing.server.close();
    closing.connections.slice().forEach(({ socket }) => {
      if (socket === answering) {
        setTimeout(() => socket.destroy(), WALLPAPER_LIMITS.REPLY_GRACE_MS);
      } else {
        socket.destroy();
      }
    });
    record("wallpaper.import_closed", { reason });
  };
  // One session at a time. `outgoing` is the backup that a "backup-send" page hands out.
  const startImport = (kind: ImportKind, keep: string | null, outgoing = "") => {
    stopImport("restarted");
    dropDelivered();
    const replaces = kind === "picture" ? replaceableBy(keep) : [];
    const pin = randomDigits(PIN_DIGITS);
    const request = nextRequest();
    const expiresAt = Date.now() + importTtlMs;
    const connections: Connection[] = [];
    const server = http.createServer((req, res) => {
      connections.filter((item) => item.socket === req.socket).forEach((item) => clearTimeout(item.deadline));
      const send = (code: number, body: string, headers: Record<string, string>) => {
        res.writeHead(code, {
          "Cache-Control": "no-store",
          Connection: "close",
          "Referrer-Policy": "no-referrer",
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
          ...headers,
        });
        res.end(body);
      };
      const reply = (code: number, value: unknown) =>
        send(code, JSON.stringify(value), { "Content-Type": "application/json" });
      // Answer without reading the request body, then drop the connection.
      const refuse = (code: number, message: string) => {
        reply(code, { error: message });
        setTimeout(() => req.socket.destroy(), WALLPAPER_LIMITS.REPLY_GRACE_MS);
      };
      const active = session;
      if (!active || active.server !== server || Date.now() >= active.expiresAt) {
        refuse(410, "This upload page is closed.");
        return;
      }
      if (!UPLOAD_HOST.test(req.headers.host || "")) {
        refuse(421, "Open the page with the address shown on the TV.");
        return;
      }
      const path = (req.url || "/").split("?")[0];
      if (req.method === "GET" && path === "/") {
        const nonce = randomDigits(KEY_DIGITS);
        send(
          200,
          kind === "picture" ? UPLOAD_PAGE(active.expiresAt, nonce) : transferPage(kind, active.expiresAt, nonce),
          {
            "Content-Security-Policy": uploadPagePolicy(nonce),
            "Content-Type": "text/html; charset=utf-8",
          },
        );
        return;
      }
      if (req.method !== "POST" || path !== (kind === "backup-send" ? "/backup" : "/upload")) {
        refuse(404, "Not found");
        return;
      }
      // Only the upload page sends both headers; another web page cannot add them without a preflight,
      // which this server never grants. Other requests therefore do not use up the PIN attempts.
      if (req.headers["x-pin"] === undefined || req.headers["content-type"] !== UPLOAD_CONTENT_TYPE) {
        refuse(400, "Invalid request");
        return;
      }
      if (!samePin(active.pin, req.headers["x-pin"])) {
        active.failures += 1;
        refuse(403, "Wrong PIN");
        if (active.failures >= WALLPAPER_LIMITS.MAX_PIN_FAILURES) {
          stopImport("too many wrong PINs", req.socket);
        }
        return;
      }
      if (kind === "backup-send") {
        send(200, outgoing, {
          "Content-Disposition": 'attachment; filename="' + BACKUP_FILE_NAME + '"',
          "Content-Type": "application/json; charset=utf-8",
        });
        stopImport("backup sent", req.socket);
        return;
      }
      if (active.uploading) {
        refuse(409, "A file is already being sent.");
        return;
      }
      active.uploading = true;
      const limit = {
        picture: WALLPAPER_LIMITS.MAX_BYTES,
        icon: ICON_LIMITS.MAX_BYTES,
        "backup-send": 0,
        "backup-receive": WALLPAPER_LIMITS.MAX_BACKUP_BYTES,
      }[kind];
      readBody(req, limit, (error, body) => {
        // The import may have ended while the image was arriving: nothing is saved then.
        if (session !== active || Date.now() >= active.expiresAt) {
          return;
        }
        if (error || !body) {
          active.uploading = false;
          refuse(
            413,
            kind === "picture"
              ? "The file is too large or the transfer stopped (at most 32 MB)."
              : "The file is too large or the transfer stopped.",
          );
          return;
        }
        if (kind === "icon") {
          let stored = false;
          try {
            stored = saveIcon(body, active.request);
          } catch {
            fail("write failed", active.request);
          }
          if (!stored) {
            active.uploading = false;
            refuse(415, "Use a PNG or JPEG of at most 1024 \u00d7 1024 pixels and 1 MB.");
            return;
          }
          reply(200, { ok: true });
          stopImport("image received", req.socket);
          return;
        }
        if (kind === "backup-receive") {
          backup = { request: active.request, text: body.toString("utf8") };
          reply(200, { ok: true });
          stopImport("backup received", req.socket);
          return;
        }
        let saved: Current | null = null;
        try {
          saved = save(body, "lan", active.replaces, active.request);
        } catch {
          fail("write failed", active.request);
        }
        if (!saved) {
          active.uploading = false;
          refuse(415, "Unsupported file: JPEG or PNG up to 50 megapixels, or MP4 H.264 up to 1080p and 30 fps.");
          return;
        }
        reply(200, { ok: true });
        stopImport("image received", req.socket);
      });
    });
    server.maxConnections = WALLPAPER_LIMITS.MAX_CONNECTIONS;
    server.setTimeout(WALLPAPER_LIMITS.SOCKET_IDLE_MS);
    // A device that opens many connections, or sends its headers very slowly, would keep phones out.
    server.on("connection", (socket: net.Socket) => {
      const peer = socket.remoteAddress;
      if (
        connections.filter((item) => item.socket.remoteAddress === peer).length >=
        WALLPAPER_LIMITS.MAX_CONNECTIONS_PER_ADDRESS
      ) {
        socket.destroy();
        return;
      }
      const connection: Connection = { socket, deadline: setTimeout(() => socket.destroy(), headersTimeoutMs) };
      connections.push(connection);
      socket.on("close", () => {
        clearTimeout(connection.deadline);
        const at = connections.indexOf(connection);
        if (at >= 0) {
          connections.splice(at, 1);
        }
      });
    });
    server.on("error", () => {
      if (session?.server === server) {
        fail("import port unavailable", request);
        stopImport("server error");
      }
    });
    session = {
      kind,
      pin,
      replaces,
      request,
      port: WALLPAPER_LIMITS.IMPORT_PORT,
      expiresAt,
      failures: 0,
      server,
      connections,
      uploading: false,
      timer: setTimeout(() => stopImport("expired"), importTtlMs),
    };
    server.listen(WALLPAPER_LIMITS.IMPORT_PORT, "0.0.0.0");
    record("wallpaper.import_opened", {});
    return { pin, port: session.port, expiresAt };
  };

  const state = () => ({
    ready: !!folder,
    busy: downloading !== null,
    download: downloading,
    // The newest request started, so that a request that ended before its reply still names its number.
    request: lastRequest,
    lastError,
    errorRequest,
    current: folder ? current() : null,
    received,
    import: session
      ? {
          kind: session.kind,
          port: session.port,
          pin: session.pin,
          expiresAt: session.expiresAt,
          request: session.request,
        }
      : null,
    ...(backup ? { backup } : {}),
    ...(icon ? { icon } : {}),
  });

  // Returns true when the request belongs to /wallpaper.
  const handle = (req: http.IncomingMessage, res: http.ServerResponse, pathname: string, query: Query) => {
    if (pathname.indexOf("/wallpaper") !== 0) {
      return false;
    }
    const reply = (code: number, value: unknown) => {
      res.writeHead(code, {
        "Access-Control-Allow-Origin": "*",
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(value));
    };
    if (!folder || !key) {
      reply(503, { error: "storage unavailable" });
      return true;
    }
    if (!samePin(key, query.k)) {
      reply(403, { error: "key required" });
      return true;
    }
    const action = pathname.slice("/wallpaper".length);
    const keep = typeof query.keep === "string" && OWN_WALLPAPER_FILE.test(query.keep) ? query.keep : null;
    const mutating = action !== "/state";
    if (mutating && req.method !== "POST") {
      reply(405, { error: "POST required" });
      return true;
    }
    try {
      if (action === "/download") {
        if (downloading !== null) {
          reply(409, { error: "busy" });
          return true;
        }
        const request = nextRequest();
        downloading = request;
        lastError = null;
        errorRequest = null;
        download(typeof query.url === "string" ? query.url : "", keep, request);
      } else if (action === "/import/start") {
        startImport("picture", keep);
      } else if (action === "/import/stop") {
        stopImport("cancelled");
        dropDelivered();
      } else if (action === "/icon/receive") {
        startImport("icon", null);
      } else if (action === "/backup/receive") {
        startImport("backup-receive", null);
      } else if (action === "/backup/send") {
        readBody(req, WALLPAPER_LIMITS.MAX_BACKUP_BYTES, (error, body) => {
          try {
            if (error || !body || !body.length) {
              reply(413, { error: "backup refused" });
              return;
            }
            startImport("backup-send", null, body.toString("utf8"));
            reply(200, state());
          } catch {
            reply(500, { error: "wallpaper request failed" });
          }
        });
        return true;
      } else if (action === "/delete") {
        // Nothing sent or downloaded before the reset may bring a picture back afterwards.
        stopImport("reset");
        dropDelivered();
        cancelDownload?.();
        remove();
      } else if (action !== "/state") {
        reply(404, { error: "unknown action" });
        return true;
      }
      reply(200, state());
    } catch {
      reply(500, { error: "wallpaper request failed" });
    }
    return true;
  };

  // Whether this service is the one listening on the loopback port.
  let owningPort = false;
  const publishKey = () => {
    if (!folder || !owningPort || key) {
      return;
    }
    try {
      const generated = randomDigits(KEY_DIGITS);
      const keyPath = folder + "/" + WALLPAPER_KEY_FILE;
      const temporary = keyPath + PARTIAL_SUFFIX;
      fs.writeFileSync(temporary, generated, { encoding: "utf8", mode: PRIVATE_FILE_MODE });
      fs.renameSync(temporary, keyPath);
      key = generated;
    } catch {
      unlink(WALLPAPER_KEY_FILE + PARTIAL_SUFFIX);
      record("wallpaper.failed", { reason: "storage setup" });
    }
  };
  const revokeKey = () => {
    key = "";
    if (folder) {
      unlink(WALLPAPER_KEY_FILE);
    }
  };

  if (host?.filesystem?.resolve) {
    try {
      host.filesystem.resolve(
        PRIVATE_DIRECTORY,
        (directory) => {
          try {
            const uri = directory.toURI();
            if (uri.indexOf(FILE_URI_PREFIX + "/") !== 0) {
              throw new Error("Private storage URI unavailable");
            }
            folder = decodeURIComponent(uri.slice(FILE_URI_PREFIX.length)).replace(/\/$/, "");
            // A key left by an earlier run belongs to a service that no longer exists.
            unlink(WALLPAPER_KEY_FILE);
            removePartials();
            publishKey();
          } catch {
            folder = null;
            record("wallpaper.failed", { reason: "storage setup" });
          }
        },
        () => record("wallpaper.failed", { reason: "storage resolve" }),
        "rw",
      );
    } catch {
      record("wallpaper.failed", { reason: "storage resolve" });
    }
  }

  return {
    handle,
    // Whether `candidate` is the launcher's private key; null when no key could be stored.
    authorizes: (candidate: unknown) => (key ? samePin(key, candidate) : null),
    // The key is published only once this service owns its port, and a new one is made every time. A program
    // that holds the port first therefore never gets a key that works later, and the launcher finds no key to send
    // while the port is not ours.
    activate() {
      owningPort = true;
      publishKey();
    },
    dispose() {
      dropDelivered();
      cancelDownload?.();
      stopImport("service stopped");
      owningPort = false;
      revokeKey();
    },
  };
};

export default createWallpaperService;
