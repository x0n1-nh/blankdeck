// Builds the parts of an MP4 file that the video check reads.
const uint = (value, bytes = 4) => {
  const out = Buffer.alloc(bytes);
  out.writeUIntBE(value, 0, bytes);
  return out;
};
const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([uint(body.length + 8), Buffer.from(type, "latin1"), body]);
};
const handler = (type) => box("hdlr", Buffer.alloc(8), Buffer.from(type), Buffer.alloc(13));
const mp4 = ({
  width = 1920,
  height = 1080,
  codec = "avc1",
  profile = 100,
  level = 40,
  scale = 30000,
  delta = 1001,
  frames = 90,
  tracks = ["vide", "soun"],
  timing = true,
  media = 64,
  indexFirst = false,
} = {}) => {
  const entry = box(
    codec,
    Buffer.alloc(24),
    uint(width, 2),
    uint(height, 2),
    Buffer.alloc(50),
    box("avcC", Buffer.from([1, profile, 0, level, 0xff, 0xe0, 0])),
  );
  const track = (type) =>
    box(
      "trak",
      box(
        "mdia",
        box("mdhd", Buffer.alloc(12), uint(scale), uint(frames * delta), Buffer.alloc(4)),
        handler(type),
        box(
          "minf",
          box(
            "stbl",
            box("stsd", Buffer.alloc(4), uint(1), entry),
            box("stts", Buffer.alloc(4), ...(timing ? [uint(1), uint(frames), uint(delta)] : [uint(0)])),
          ),
        ),
      ),
    );
  const movie = box("moov", ...tracks.map(track));
  const data = box("mdat", Buffer.alloc(media, 3));
  return Buffer.concat([
    box("ftyp", Buffer.from("isom"), Buffer.alloc(4)),
    ...(indexFirst ? [movie, data] : [data, movie]),
  ]);
};

module.exports = { box, mp4, uint };
