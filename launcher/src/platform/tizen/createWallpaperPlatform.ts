// Q65B fork: the launcher side of personal wallpapers.
// Talks to the on-TV service over loopback with the key from the private folder, reads USB storage
// with tizen.filesystem and finds the TV's own address for the phone/computer upload page.
import type { CustomImage } from "../../contracts/preferences";
import { ICON_LIMITS, iconFileName, iconProblem, OWN_ICON_FILE } from "../../shared/wallpaper/iconFiles";
import { videoProblem } from "../../shared/wallpaper/videoFiles";
import {
  countJpegScans,
  detectImageType,
  imageProblem,
  jpegPictureEnded,
  MEDIA_EXTENSION,
  OWN_WALLPAPER_FILE,
  PARTIAL_SUFFIX,
  PARTIAL_WALLPAPER_FILE,
  TOO_MANY_JPEG_SCANS,
  tooManyJpegScans,
  WALLPAPER_KEY_FILE,
  WALLPAPER_LIMITS,
  wallpaperFileName,
  type WallpaperProgress,
  type WallpaperType,
} from "../../shared/wallpaper/wallpaperFiles";

const PRIVATE = "wgt-private";
const REQUEST_TIMEOUT_MS = 8000;

export interface WallpaperServiceState extends WallpaperProgress {
  // A received settings backup, until it is taken.
  readonly backup?: { readonly request: number; readonly text: string };
  readonly busy: boolean;
  readonly current: (CustomImage & { readonly size: number; readonly at: number }) | null;
  // A received app icon, until it is taken.
  readonly icon?: CustomImage & { readonly request: number };
  readonly import: {
    readonly expiresAt: number;
    readonly kind?: ImportKind;
    readonly pin: string;
    readonly port: number;
    readonly request: number;
  } | null;
  readonly lastError: string | null;
  readonly ready: boolean;
  readonly received: (CustomImage & { readonly request: number }) | null;
  readonly request: number;
}
export type ImportKind = "picture" | "icon" | "backup-send" | "backup-receive";
export type WallpaperAction =
  "state" | "download" | "import/start" | "import/stop" | "delete" | "icon/receive" | "backup/send" | "backup/receive";
export interface UsbImage {
  readonly name: string;
  readonly path: string;
}
export interface WallpaperPlatform {
  address(done: (ip: string | null) => void): void;
  call(
    action: WallpaperAction,
    params: Record<string, string>,
    done: (state: WallpaperServiceState | null) => void,
    body?: string,
  ): void;
  copyFromUsb(image: UsbImage, done: (image: CustomImage | null, error?: string) => void): void;
  copyIconFromUsb(image: UsbImage, done: (image: CustomImage | null, error?: string) => void): void;
  // The files whose name matches `extension`: wallpaper files unless another is given.
  listUsb(done: (images: readonly UsbImage[]) => void, extension?: RegExp): void;
  // Deletes one stored picture or icon, such as a USB copy that finished after a reset.
  removeFile(file: string): void;
  // Deletes the stored pictures directly, for when the service cannot be reached.
  removeFiles(): void;
  // Deletes every stored icon.
  removeIcons(): void;
}

interface FileHandle {
  close(): void;
  readData(size?: number): Uint8Array;
  readString(): string;
  seek(offset: number, whence?: "BEGIN" | "CURRENT" | "END"): number;
}
interface Storage {
  readonly label: string;
  readonly state: string;
  readonly type: string;
}
export interface WallpaperTizen {
  filesystem?: {
    copyFile?(source: string, destination: string, overwrite: boolean, done: () => void, failed: () => void): void;
    deleteFile?(path: string, done?: () => void, failed?: () => void): void;
    isDirectory?(path: string): boolean;
    listDirectory?(path: string, done: (names: string[]) => void, failed: () => void): void;
    listStorages?(done: (storages: Storage[]) => void, failed: () => void): void;
    openFile?(path: string, mode: "r"): FileHandle;
    rename?(path: string, newName: string, done: () => void, failed: () => void): void;
    toURI?(path: string): string;
  };
  systeminfo?: {
    getPropertyValue(key: string, done: (value: unknown) => void, failed: () => void): void;
  };
}
interface WallpaperHost {
  AeroTizen: { tizen?: WallpaperTizen | null };
  setTimeout(callback: () => void, delay: number): number;
  XMLHttpRequest: new () => XMLHttpRequest;
}

export const readKey = (tizen: WallpaperTizen | null | undefined) => {
  try {
    const file = tizen?.filesystem?.openFile?.(PRIVATE + "/" + WALLPAPER_KEY_FILE, "r");
    if (!file) {
      return null;
    }
    try {
      const key = file.readString().trim();
      return /^[0-9]{32}$/.test(key) ? key : null;
    } finally {
      file.close();
    }
  } catch {
    return null;
  }
};

const isStoredPicture = (name: string) => OWN_WALLPAPER_FILE.test(name) || PARTIAL_WALLPAPER_FILE.test(name);

const list = (tizen: WallpaperTizen | null | undefined, path: string) =>
  new Promise<string[]>((resolve) => {
    try {
      tizen?.filesystem?.listDirectory?.(path, resolve, () => resolve([]));
      if (!tizen?.filesystem?.listDirectory) {
        resolve([]);
      }
    } catch {
      resolve([]);
    }
  });

// Scans can lie anywhere in a JPEG, so the copy on the TV is read to the end of the picture, one header-sized part
// at a time.
const tooManyScansInFile = (file: FileHandle, header: Uint8Array, size: number) => {
  let scans = countJpegScans(header);
  let offset = header.length;
  while (offset < size && !jpegPictureEnded(scans) && !tooManyJpegScans(scans)) {
    const part = file.readData(Math.min(WALLPAPER_LIMITS.HEADER_BYTES, size - offset));
    if (!part.length) {
      break;
    }
    scans = countJpegScans(part, scans);
    offset += part.length;
  }
  return tooManyJpegScans(scans);
};

// The same for an app icon, which is small enough to be checked whole.
const inspectUsbIcon = (file: FileHandle) => {
  const size = file.seek(0, "END");
  if (!(size > 0 && size <= ICON_LIMITS.MAX_BYTES)) {
    return { problem: "size" };
  }
  file.seek(0, "BEGIN");
  const bytes = file.readData(size);
  const type = detectImageType(bytes);
  if (!type || type === "mp4") {
    return { problem: "type" };
  }
  const problem = iconProblem(bytes, type, size);
  return problem ? { problem } : { type };
};

// The type and size of a USB picture, or why it must not be copied to the TV. Only the start of the file is
// read, unless the whole file is checked (the copy on the TV).
const inspectUsbImage = (file: FileHandle, whole: boolean) => {
  const size = file.seek(0, "END");
  if (!(size > 0 && size <= WALLPAPER_LIMITS.MAX_BYTES)) {
    return { problem: "size" };
  }
  file.seek(0, "BEGIN");
  const header = file.readData(Math.min(size, WALLPAPER_LIMITS.HEADER_BYTES));
  const type = detectImageType(header);
  if (!type) {
    return { problem: "type" };
  }
  if (type === "mp4") {
    const problem = videoProblem((offset, length) => {
      file.seek(offset, "BEGIN");
      return file.readData(length);
    }, size);
    return problem ? { problem } : { type };
  }
  const problem = imageProblem(header, type);
  if (problem) {
    return { problem };
  }
  return whole && type === "jpg" && tooManyScansInFile(file, header, size)
    ? { problem: TOO_MANY_JPEG_SCANS }
    : { type };
};

export const createWallpaperPlatform = (host: WallpaperHost, serviceUrl: string): WallpaperPlatform => {
  const tizen = () => host.AeroTizen.tizen;
  const remove = (name: string) => {
    try {
      tizen()?.filesystem?.deleteFile?.(PRIVATE + "/" + name);
    } catch {
      /* Already gone, or replaced on the next save. */
    }
  };
  // Copies a checked USB file into the private folder under a new name.
  const importUsb = (
    image: UsbImage,
    check: (file: FileHandle, whole: boolean) => { problem?: string; type?: WallpaperType },
    fileName: (type: WallpaperType) => string,
    replaced: (name: string) => boolean,
    done: (image: CustomImage | null, error?: string) => void,
  ) => {
    const fs = tizen()?.filesystem;
    if (!fs?.openFile || !fs.copyFile || !fs.rename || !fs.toURI) {
      done(null, "unsupported");
      return;
    }
    const open = fs.openFile.bind(fs);
    const inspect = (path: string, whole: boolean): ReturnType<typeof check> => {
      try {
        const file = open(path, "r");
        try {
          return check(file, whole);
        } finally {
          file.close();
        }
      } catch {
        return { problem: "unreadable" };
      }
    };
    const inspected = inspect(image.path, false);
    if (!inspected.type) {
      done(null, inspected.problem);
      return;
    }
    const name = fileName(inspected.type);
    const target = PRIVATE + "/" + name;
    const partial = target + PARTIAL_SUFFIX;
    const toURI = fs.toURI;
    const discard = (problem: string | undefined) => {
      remove(name + PARTIAL_SUFFIX);
      done(null, problem);
    };
    const failed = () => discard("copy");
    // Copy under a temporary name, so that a broken copy is never taken for a wallpaper.
    const copy = (replaces: readonly string[]) => {
      const cleanUp = () => {
        // Keep only the new image, as the service does for downloads and uploads. As there, a picture
        // stored after this copy started is never deleted: it may be in use by now.
        replaces.filter(replaced).forEach(remove);
        done({ file: name, uri: toURI(target) });
      };
      try {
        fs.copyFile?.(
          image.path,
          partial,
          true,
          () => {
            // Check what was actually copied: a drive can return other data the second time.
            const copied = inspect(partial, true);
            if (copied.type !== inspected.type) {
              discard(copied.problem || "type");
              return;
            }
            try {
              // Tizen takes a new name in the same folder here, not a path.
              fs.rename?.(partial, name, cleanUp, failed);
            } catch {
              failed();
            }
          },
          failed,
        );
      } catch {
        failed();
      }
    };
    void list(tizen(), PRIVATE).then(copy);
  };
  return {
    call(action, params, done, body) {
      // The service writes a new key each time it starts; read it for every request.
      const key = readKey(tizen());
      if (!key) {
        done(null);
        return;
      }
      const query = Object.keys(params)
        .map((name) => "&" + encodeURIComponent(name) + "=" + encodeURIComponent(params[name]))
        .join("");
      const request = new host.XMLHttpRequest();
      let finished = false;
      const finish = (value: WallpaperServiceState | null) => {
        if (!finished) {
          finished = true;
          done(value);
        }
      };
      request.onload = () => {
        try {
          finish(request.status === 200 ? (JSON.parse(request.responseText) as WallpaperServiceState) : null);
        } catch {
          finish(null);
        }
      };
      request.onerror = request.ontimeout = () => finish(null);
      try {
        request.open(action === "state" ? "GET" : "POST", serviceUrl + "/wallpaper/" + action + "?k=" + key + query);
        request.timeout = REQUEST_TIMEOUT_MS;
        // A string body needs no preflight request.
        request.send(body);
      } catch {
        finish(null);
      }
    },
    address(done) {
      const info = tizen()?.systeminfo;
      if (!info) {
        done(null);
        return;
      }
      const read = (property: string, next: (ip: string | null) => void) => {
        try {
          info.getPropertyValue(
            property,
            (value) => {
              const ip = value && typeof value === "object" && "ipAddress" in value ? String(value.ipAddress) : "";
              next(/^\d{1,3}(\.\d{1,3}){3}$/.test(ip) && ip !== "0.0.0.0" ? ip : null);
            },
            () => next(null),
          );
        } catch {
          next(null);
        }
      };
      read("WIFI_NETWORK", (wifi) => (wifi ? done(wifi) : read("ETHERNET_NETWORK", done)));
    },
    listUsb(done, extension = MEDIA_EXTENSION) {
      const fs = tizen()?.filesystem;
      if (!fs?.listStorages) {
        done([]);
        return;
      }
      const scan = async (storages: Storage[]) => {
        const found: UsbImage[] = [];
        const visit = async (path: string, depth: number) => {
          for (const name of await list(tizen(), path)) {
            if (found.length >= WALLPAPER_LIMITS.MAX_USB_RESULTS || name.charAt(0) === ".") {
              continue;
            }
            const child = path + "/" + name;
            if (extension.test(name)) {
              found.push({ name: depth ? path.split("/").slice(1).join("/") + "/" + name : name, path: child });
            } else if (depth < 2) {
              let directory = false;
              try {
                directory = !!fs.isDirectory?.(child);
              } catch {
                directory = false;
              }
              if (directory) {
                await visit(child, depth + 1);
              }
            }
          }
        };
        for (const storage of storages) {
          if (storage.type === "EXTERNAL" && storage.state === "MOUNTED") {
            await visit(storage.label, 0);
          }
        }
        done(found);
      };
      fs.listStorages(
        (storages) => {
          void scan(storages);
        },
        () => done([]),
      );
    },
    copyFromUsb(image, done) {
      importUsb(image, inspectUsbImage, (type) => wallpaperFileName(type, Date.now()), isStoredPicture, done);
    },
    copyIconFromUsb(image, done) {
      const name = (type: WallpaperType) => iconFileName(type === "png" ? "png" : "jpg", Date.now());
      importUsb(image, inspectUsbIcon, name, () => false, done);
    },
    removeIcons() {
      void list(tizen(), PRIVATE).then((names) => names.filter((name) => OWN_ICON_FILE.test(name)).forEach(remove));
    },
    removeFile(file) {
      if (isStoredPicture(file) || OWN_ICON_FILE.test(file)) {
        remove(file);
      }
    },
    removeFiles() {
      void list(tizen(), PRIVATE).then((names) => names.filter(isStoredPicture).forEach(remove));
    },
  };
};
