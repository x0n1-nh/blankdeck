// Q65B fork: rules shared by the launcher UI, the on-TV service and the tests for personal wallpapers.

export type ImageType = "jpg" | "png";
export type WallpaperType = ImageType | "mp4";

export const WALLPAPER_LIMITS = {
  // A 4K JPEG is usually 1-8 MB; PNG can be larger.
  MAX_BYTES: 32 * 1024 * 1024,
  // The TV decodes the whole picture in memory, so the file size does not bound its cost. Provisional until
  // TV tests confirm them: a 10109×4542 picture is the largest recorded as working on the reference TV.
  MAX_PIXELS: 50 * 1000 * 1000,
  MAX_SIDE_PIXELS: 12000,
  // A progressive JPEG usually has about 10 scans. Each scan makes the decoder pass over the whole picture again.
  MAX_JPEG_SCANS: 64,
  // Enough to reach the JPEG frame header behind large camera metadata.
  HEADER_BYTES: 1024 * 1024,
  IMPORT_PORT: 47791,
  IMPORT_TTL_MS: 10 * 60 * 1000,
  MAX_PIN_FAILURES: 5,
  MAX_CONNECTIONS: 8,
  // A phone browser needs two or three at once; the rest stay free for other devices.
  MAX_CONNECTIONS_PER_ADDRESS: 4,
  // A connection must send its complete request headers in this time, or it is closed.
  HEADERS_TIMEOUT_MS: 10 * 1000,
  SOCKET_IDLE_MS: 30 * 1000,
  // Time left to deliver a last reply before its connection is destroyed.
  REPLY_GRACE_MS: 1000,
  DOWNLOAD_TIMEOUT_MS: 30 * 1000,
  MAX_REDIRECTS: 3,
  MAX_URL_LENGTH: 2000,
  MAX_USB_RESULTS: 60,
  // A settings backup is a few kilobytes; the limit leaves room for the largest dock, folders and links.
  MAX_BACKUP_BYTES: 256 * 1024,
} as const;

export const WALLPAPER_KEY_FILE = "wallpaper-key";
export const WALLPAPER_NAME = /^wallpaper-([0-9]{1,16})\.(jpg|png|mp4)$/;
// Also matches the WebP files that earlier builds stored, so that cleanup and reset remove them.
export const OWN_WALLPAPER_FILE = /^wallpaper-([0-9]{1,16})\.(jpg|png|webp|mp4)$/;
export const PARTIAL_WALLPAPER_FILE = /^wallpaper-(key|[0-9]{1,16}\.(jpg|png|webp|mp4))\.part$/;
export const PARTIAL_SUFFIX = ".part";
// The files offered from a USB drive.
export const MEDIA_EXTENSION = /\.(jpe?g|png|mp4)$/i;
const VIDEO_FILE = /\.mp4$/i;
export const isVideoWallpaper = (nameOrUri: string) => VIDEO_FILE.test(nameOrUri);

type Bytes = ArrayLike<number>;
interface ImageSize {
  readonly height: number;
  readonly width: number;
}

const byteAt = (bytes: Bytes, index: number) => (index < bytes.length ? bytes[index] : -1);

// Recognise the file by its first bytes, never by name or by a server's Content-Type.
export const detectImageType = (bytes: Bytes): WallpaperType | null => {
  if (byteAt(bytes, 0) === 0xff && byteAt(bytes, 1) === 0xd8 && byteAt(bytes, 2) === 0xff) {
    return "jpg";
  }
  // MP4 starts with its file type box; videoProblem() decides whether this one is a playable video.
  if ("ftyp".split("").every((letter, index) => byteAt(bytes, 4 + index) === letter.charCodeAt(0))) {
    return "mp4";
  }
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return signature.every((value, index) => byteAt(bytes, index) === value) ? "png" : null;
};

const readUint16 = (bytes: Bytes, offset: number) => bytes[offset] * 256 + bytes[offset + 1];
const readUint32 = (bytes: Bytes, offset: number) => readUint16(bytes, offset) * 65536 + readUint16(bytes, offset + 2);

// PNG: the IHDR chunk is always first.
const pngSize = (bytes: Bytes): ImageSize | null => {
  const header = [0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52];
  if (bytes.length < 24 || !header.every((value, index) => bytes[8 + index] === value)) {
    return null;
  }
  return { width: readUint32(bytes, 16), height: readUint32(bytes, 20) };
};

// Start-of-frame markers; C4, C8 and CC share the range but describe something else.
const isFrameMarker = (marker: number) =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
const isStandaloneMarker = (marker: number) => marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8);

// JPEG: walk the segments up to the first frame header. Anything unexpected counts as unreadable.
const jpegSize = (bytes: Bytes): ImageSize | null => {
  let offset = 2;
  while (offset + 3 < bytes.length) {
    const marker = bytes[offset + 1];
    if (bytes[offset] !== 0xff || marker === 0x00 || marker === 0xd9 || marker === 0xda) {
      return null;
    }
    if (marker === 0xff) {
      offset += 1;
    } else if (isStandaloneMarker(marker)) {
      offset += 2;
    } else {
      const length = readUint16(bytes, offset + 2);
      if (length < 2) {
        return null;
      }
      if (isFrameMarker(marker)) {
        return length < 7 || offset + 8 >= bytes.length
          ? null
          : { height: readUint16(bytes, offset + 5), width: readUint16(bytes, offset + 7) };
      }
      offset += 2 + length;
    }
  }
  return null;
};

const PNG_CHUNKS_OFFSET = 8;
const PNG_CHUNK_FRAME_BYTES = 12;
const chunkType = (bytes: Bytes, offset: number) =>
  String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);

// Chromium plays animated PNGs, and an animation is declared (acTL) before the first image data (IDAT). A large
// animation would decode every frame each time Home starts.
const pngProblem = (bytes: Bytes): string | null => {
  let offset = PNG_CHUNKS_OFFSET;
  while (offset + PNG_CHUNK_FRAME_BYTES <= bytes.length) {
    const type = chunkType(bytes, offset);
    if (type === "acTL") {
      return "animated image";
    }
    if (type === "IDAT") {
      return null;
    }
    offset += PNG_CHUNK_FRAME_BYTES + readUint32(bytes, offset);
  }
  return "image data unreadable";
};

// Where the scan counter is in the file, so that it can continue with the next part of the same file.
const ScanPhase = {
  Marker: 0,
  Code: 1,
  LengthHigh: 2,
  LengthLow: 3,
  Skip: 4,
  Coded: 5,
  CodedMarker: 6,
  Done: 7,
} as const;
type ScanStep = (typeof ScanPhase)[keyof typeof ScanPhase];
export interface JpegScans {
  readonly count: number;
  readonly high: number;
  readonly marker: number;
  readonly phase: ScanStep;
  readonly remaining: number;
}
export const NO_JPEG_SCANS: JpegScans = { count: 0, high: 0, marker: 0, phase: ScanPhase.Marker, remaining: 0 };
const JPEG_MARKER_PREFIX = 0xff;
const JPEG_START_OF_SCAN = 0xda;
const JPEG_END_OF_IMAGE = 0xd9;
const JPEG_STUFFED_BYTE = 0x00;
const isRestartMarker = (marker: number) => marker >= 0xd0 && marker <= 0xd7;

// Counts the scans of the picture the way a decoder reads it, continuing from an earlier part of the same file:
// segments are skipped by their length, coded data runs to the next real marker, stray bytes between segments
// are skipped as decoders do, and counting stops at the end of the picture. Data after it, such as the video of
// a motion photo, and bytes inside metadata are never counted.
export const countJpegScans = (bytes: Bytes, from: JpegScans = NO_JPEG_SCANS): JpegScans => {
  let { count, high, marker, phase, remaining } = from;
  const segment = (code: number): ScanStep => {
    if (code === JPEG_END_OF_IMAGE) {
      return ScanPhase.Done;
    }
    if (code === JPEG_MARKER_PREFIX) {
      return ScanPhase.Code;
    }
    if (code === JPEG_STUFFED_BYTE || isStandaloneMarker(code)) {
      return ScanPhase.Marker;
    }
    marker = code;
    return ScanPhase.LengthHigh;
  };
  let index = 0;
  while (index < bytes.length && phase !== ScanPhase.Done) {
    const byte = bytes[index];
    if (phase === ScanPhase.Skip) {
      const step = Math.min(remaining, bytes.length - index);
      remaining -= step;
      index += step;
      if (!remaining) {
        phase = marker === JPEG_START_OF_SCAN ? ScanPhase.Coded : ScanPhase.Marker;
      }
      continue;
    }
    if (phase === ScanPhase.Marker) {
      phase = byte === JPEG_MARKER_PREFIX ? ScanPhase.Code : ScanPhase.Marker;
    } else if (phase === ScanPhase.Code) {
      phase = segment(byte);
    } else if (phase === ScanPhase.LengthHigh) {
      high = byte;
      phase = ScanPhase.LengthLow;
    } else if (phase === ScanPhase.LengthLow) {
      remaining = Math.max(0, high * 256 + byte - 2);
      if (marker === JPEG_START_OF_SCAN) {
        count += 1;
      }
      phase = ScanPhase.Skip;
      if (!remaining) {
        phase = marker === JPEG_START_OF_SCAN ? ScanPhase.Coded : ScanPhase.Marker;
      }
    } else if (phase === ScanPhase.Coded) {
      phase = byte === JPEG_MARKER_PREFIX ? ScanPhase.CodedMarker : ScanPhase.Coded;
    } else if (byte === JPEG_STUFFED_BYTE || isRestartMarker(byte)) {
      phase = ScanPhase.Coded;
    } else {
      phase = segment(byte);
    }
    index += 1;
  }
  return { count, high, marker, phase, remaining };
};
// The decoder stops here, so nothing after it needs to be read.
export const jpegPictureEnded = (scans: JpegScans) => scans.phase === ScanPhase.Done;
export const tooManyJpegScans = (scans: JpegScans) => scans.count > WALLPAPER_LIMITS.MAX_JPEG_SCANS;
export const TOO_MANY_JPEG_SCANS = "too many JPEG scans";

// Why a picture of this type must not be decoded on the TV, or null when its size is acceptable.
export const imageDimensions = (bytes: Bytes, type: ImageType) => (type === "png" ? pngSize(bytes) : jpegSize(bytes));
export const imageSizeProblem = (bytes: Bytes, type: ImageType): string | null => {
  const size = imageDimensions(bytes, type);
  if (!size || !size.width || !size.height) {
    return "image dimensions unreadable";
  }
  const { MAX_PIXELS, MAX_SIDE_PIXELS } = WALLPAPER_LIMITS;
  if (size.width > MAX_SIDE_PIXELS || size.height > MAX_SIDE_PIXELS || size.width * size.height > MAX_PIXELS) {
    return "image resolution too large";
  }
  return null;
};

// Why the TV must not decode this picture, or null. Reads the bytes given; for USB that is the start of the file.
export const imageProblem = (bytes: Bytes, type: ImageType): string | null => {
  const problem = imageSizeProblem(bytes, type);
  if (problem || type === "png") {
    return problem || pngProblem(bytes);
  }
  return tooManyJpegScans(countJpegScans(bytes)) ? TOO_MANY_JPEG_SCANS : null;
};

export const wallpaperFileName = (type: WallpaperType, now: number) => "wallpaper-" + Math.floor(now) + "." + type;

const URL_PARTS = /^(https?):\/\/([^/?#]+)([/?#].*)?$/i;
// A dotted host name or IPv4 address with an optional port: no user name, password or IPv6 literal.
const URL_AUTHORITY = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+\.?(?::([0-9]{1,5}))?$/;
const MAX_PORT = 65535;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
// A dotted host name followed by a port, which would otherwise read as a scheme ("a.example:8080").
const HOST_AND_PORT = /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)+\.?:[0-9]+(?:[/?#]|$)/i;

// Only http(s) addresses with a plain host; typed addresses without a scheme get https://.
// The service decides separately which destinations it may connect to.
export const normalizeImageUrl = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > WALLPAPER_LIMITS.MAX_URL_LENGTH || /\s/.test(trimmed)) {
    return null;
  }
  const hasScheme = URL_SCHEME.test(trimmed) && !HOST_AND_PORT.test(trimmed);
  const withScheme = hasScheme ? trimmed : "https://" + trimmed;
  const parts = URL_PARTS.exec(withScheme);
  const authority = parts && URL_AUTHORITY.exec(parts[2]);
  if (!parts || !authority) {
    return null;
  }
  const port = authority[1] === undefined ? null : Number(authority[1]);
  if (port !== null && (port < 1 || port > MAX_PORT)) {
    return null;
  }
  return parts[1].toLowerCase() + "://" + parts[2] + (parts[3] || "");
};

export const samePin = (expected: string, received: unknown) => {
  if (typeof received !== "string" || received.length !== expected.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < expected.length; index++) {
    difference |= expected.charCodeAt(index) ^ received.charCodeAt(index);
  }
  return difference === 0;
};

// The requests that the settings panel started since it last stopped waiting. Request numbers only grow.
export interface WallpaperWait {
  // The newest request whose picture was applied, so that an older result never replaces it.
  readonly applied: number;
  readonly first: number;
  readonly last: number;
}
// What the service reports about its requests.
export interface WallpaperProgress {
  readonly download: number | null;
  readonly errorRequest: number | null;
  readonly import: { readonly request: number } | null;
  readonly received: { readonly file: string; readonly request: number; readonly uri: string } | null;
}

export const waitForRequest = (wait: WallpaperWait | null, request: number): WallpaperWait => ({
  applied: wait ? wait.applied : 0,
  first: wait ? wait.first : request,
  last: request,
});

// The settings panel applies only pictures from requests it started, newest first, and only if they differ from
// the saved one; opening the panel never changes the wallpaper. It keeps waiting while any of its requests runs:
// an import stays open after a refused picture.
export const followWallpaper = (
  wait: WallpaperWait | null,
  service: WallpaperProgress | null,
  savedFile: string | undefined,
) => {
  if (!wait || !service) {
    return { apply: null, failed: false, wait: null };
  }
  const ours = (request: number | null) => request !== null && request >= wait.first && request <= wait.last;
  const received = service.received;
  const fresh = !!received && ours(received.request) && received.request > wait.applied;
  const apply = received && fresh && received.file !== savedFile ? { file: received.file, uri: received.uri } : null;
  // Any request started here may still deliver: a download refused at once must not end the wait for an open import.
  const running = (!!service.import && ours(service.import.request)) || ours(service.download);
  return {
    apply,
    failed: !apply && ours(service.errorRequest),
    wait: running ? { ...wait, applied: received && fresh ? received.request : wait.applied } : null,
  };
};
