// Q65B fork: which video files may become an animated wallpaper: MP4 with one H.264 picture track, at most
// 1080p and 30 fps. Only the structure is read; the declared values are what is checked. The file is reached
// through `read`, so that a USB file, whose index may be at its end, is never read whole.

export const VIDEO_LIMITS = {
  MAX_WIDTH: 1920,
  MAX_HEIGHT: 1080,
  // Leaves room for 30000/1001 and for rounding in the file's timing table.
  MAX_FRAMES_PER_SECOND: 30.5,
  // The index of a short 1080p loop is a few tens of kilobytes.
  MAX_INDEX_BYTES: 1024 * 1024,
  MAX_BOXES: 256,
} as const;

export type ByteReader = (offset: number, length: number) => ArrayLike<number>;

interface Box {
  readonly end: number;
  readonly start: number;
  readonly type: string;
}

const UNREADABLE = "video unreadable";
const UNSUPPORTED = "unsupported video";
const HEADER = 8;
const LONG_HEADER = 16;
// Fixed fields before the child boxes of an H.264 sample entry.
const SAMPLE_ENTRY_BYTES = 86;
// Baseline, Main and High: the profiles a TV decoder is expected to handle.
const PROFILES = [66, 77, 100];
// Level 4.2 covers 1080p.
const MAX_LEVEL = 42;

const uint16 = (bytes: ArrayLike<number>, at: number) => bytes[at] * 256 + bytes[at + 1];
const uint32 = (bytes: ArrayLike<number>, at: number) => uint16(bytes, at) * 65536 + uint16(bytes, at + 2);
const text = (bytes: ArrayLike<number>, at: number) =>
  String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);

// The boxes between `from` and `to`, or null when their lengths do not add up.
const boxes = (read: ByteReader, from: number, to: number): Box[] | null => {
  const found: Box[] = [];
  let offset = from;
  while (offset < to) {
    if (found.length >= VIDEO_LIMITS.MAX_BOXES || offset + HEADER > to) {
      return null;
    }
    const head = read(offset, Math.min(LONG_HEADER, to - offset));
    let length = uint32(head, 0);
    let header = HEADER;
    if (length === 1) {
      if (head.length < LONG_HEADER) {
        return null;
      }
      length = uint32(head, 8) * 4294967296 + uint32(head, 12);
      header = LONG_HEADER;
    } else if (length === 0) {
      length = to - offset;
    }
    if (!(length >= header) || offset + length > to) {
      return null;
    }
    found.push({ type: text(head, 4), start: offset + header, end: offset + length });
    offset += length;
  }
  return found;
};

const only = (list: Box[] | null, type: string) => {
  const matching = (list || []).filter((box) => box.type === type);
  return matching.length === 1 ? matching[0] : null;
};

// Why the picture track cannot be played, or null.
const trackProblem = (index: ArrayLike<number>, read: ByteReader, media: Box[]): string | null => {
  const children = (box: Box | null) => box && boxes(read, box.start, box.end);
  const header = only(media, "mdhd");
  const table = children(only(children(only(media, "minf")), "stbl"));
  const description = only(table, "stsd");
  const timing = only(table, "stts");
  if (!header || !description || !timing || header.end - header.start < 20 || timing.end - timing.start < 8) {
    return UNREADABLE;
  }
  const entry = description.start + 8;
  if (entry + SAMPLE_ENTRY_BYTES > description.end || uint32(index, description.start + 4) !== 1) {
    return UNSUPPORTED;
  }
  const format = text(index, entry + 4);
  const length = uint32(index, entry);
  if ((format !== "avc1" && format !== "avc3") || length < SAMPLE_ENTRY_BYTES || entry + length > description.end) {
    return UNSUPPORTED;
  }
  const settings = only(boxes(read, entry + SAMPLE_ENTRY_BYTES, entry + length), "avcC");
  if (!settings || settings.end - settings.start < 4) {
    return UNSUPPORTED;
  }
  if (!PROFILES.includes(index[settings.start + 1]) || index[settings.start + 3] > MAX_LEVEL) {
    return UNSUPPORTED;
  }
  const width = uint16(index, entry + 32);
  const height = uint16(index, entry + 34);
  if (!width || !height) {
    return UNREADABLE;
  }
  if (width > VIDEO_LIMITS.MAX_WIDTH || height > VIDEO_LIMITS.MAX_HEIGHT) {
    return "video resolution too large";
  }
  // Version 1 headers use 64-bit dates before the time scale.
  const scale = uint32(index, header.start + (index[header.start] === 1 ? 20 : 12));
  const entries = uint32(index, timing.start + 4);
  if (!entries || timing.start + 8 + entries * 8 > timing.end) {
    // A fragmented file keeps its timing elsewhere.
    return UNSUPPORTED;
  }
  let frames = 0;
  let duration = 0;
  for (let at = timing.start + 8; at < timing.start + 8 + entries * 8; at += 8) {
    frames += uint32(index, at);
    duration += uint32(index, at) * uint32(index, at + 4);
  }
  if (!scale || !duration || !frames) {
    return UNREADABLE;
  }
  return (frames * scale) / duration > VIDEO_LIMITS.MAX_FRAMES_PER_SECOND ? "video frame rate too high" : null;
};

// Why the TV must not play this file, or null.
export const videoProblem = (read: ByteReader, size: number): string | null => {
  const top = boxes(read, 0, size);
  const movie = only(top, "moov");
  const indexBytes = movie ? movie.end - movie.start : 0;
  if (!top || !movie || top[0].type !== "ftyp" || !indexBytes || indexBytes > VIDEO_LIMITS.MAX_INDEX_BYTES) {
    return UNREADABLE;
  }
  // The index is read once; positions inside it are relative to its start.
  const length = movie.end - movie.start;
  const index = read(movie.start, length);
  if (index.length < length) {
    return UNREADABLE;
  }
  const inside: ByteReader = (offset, count) => {
    const part: number[] = [];
    for (let at = offset; at < offset + count && at < length; at++) {
      part.push(index[at]);
    }
    return part;
  };
  const pictures: Box[][] = [];
  for (const track of (boxes(inside, 0, length) || []).filter((box) => box.type === "trak")) {
    const media = only(boxes(inside, track.start, track.end), "mdia");
    const parts = media && boxes(inside, media.start, media.end);
    const handler = only(parts, "hdlr");
    if (parts && handler && handler.end - handler.start >= 12 && text(index, handler.start + 8) === "vide") {
      pictures.push(parts);
    }
  }
  return pictures.length === 1 ? trackProblem(index, inside, pictures[0]) : UNSUPPORTED;
};
