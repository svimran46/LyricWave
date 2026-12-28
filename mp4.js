/**
 * LyricWave MP4 writer: puts H.264 frames from the browser's VideoEncoder into a plain .mp4 file
 * (one video track, constant frame rate, no sound). Pure function, no DOM.
 */

const text = (s) => Array.from(s, (c) => c.charCodeAt(0));
const u16 = (n) => [(n >>> 8) & 255, n & 255];
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const zeros = (n) => new Array(n).fill(0);

/** One box: 4-byte size, 4-byte name, contents (arrays of bytes or nested boxes). */
function box(type, ...parts) {
  const size = 8 + parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(size);
  out.set(u32(size), 0);
  out.set(text(type), 4);
  let at = 8;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

const table = (rows, toBytes) => {
  const out = [...u32(rows.length)];
  for (const r of rows) out.push(...toBytes(r));
  return out;
};

const MATRIX = [1, 0, 0, 0, 1, 0, 0, 0, 0x4000].flatMap((v, i) => u32(i === 8 ? 0x40000000 : v * 0x10000));

/**
 * @param {{ width: number, height: number, fps: number, avcC: Uint8Array,
 *   frames: { data: Uint8Array, key: boolean, index: number }[] }} opts
 *   frames in the order the encoder returned them; `index` is each frame's place in the film
 * @returns {Uint8Array[]} file parts, ready for new Blob(parts)
 */
export function buildMp4({ width, height, fps, avcC, frames }) {
  const TICKS = 1000; // per frame, so any whole frame rate is exact
  const timescale = fps * TICKS;
  const duration = frames.length * TICKS;

  const ftyp = box('ftyp', text('isom'), u32(0x200), text('isomiso2avc1mp41'));
  const dataSize = frames.reduce((n, f) => n + f.data.length, 0);
  const mdatHead = new Uint8Array([...u32(8 + dataSize), ...text('mdat')]);
  const dataStart = ftyp.length + mdatHead.length;

  const avc1 = box('avc1', zeros(6), u16(1), zeros(16), u16(width), u16(height),
    u32(0x480000), u32(0x480000), u32(0), u16(1), zeros(32), u16(24), [255, 255], box('avcC', avcC));

  // Frames that are stored before earlier ones (B-frames) need a display offset
  const delay = Math.max(0, ...frames.map((f, i) => i - f.index));
  const reordered = frames.some((f, i) => f.index !== i);

  const stbl = box('stbl',
    box('stsd', u32(0), u32(1), avc1),
    box('stts', u32(0), table([[frames.length, TICKS]], ([n, d]) => [...u32(n), ...u32(d)])),
    ...(reordered ? [box('ctts', u32(0), table(frames, (f) => [...u32(1), ...u32((f.index - frames.indexOf(f) + delay) * TICKS)]))] : []),
    box('stss', u32(0), table(frames.map((f, i) => (f.key ? i + 1 : 0)).filter(Boolean), u32)),
    box('stsc', u32(0), table([[1, frames.length, 1]], (r) => r.flatMap(u32))),
    box('stsz', u32(0), u32(0), table(frames, (f) => u32(f.data.length))),
    box('stco', u32(0), table([dataStart], u32)));

  const minf = box('minf',
    box('vmhd', u32(1), zeros(8)),
    box('dinf', box('dref', u32(0), u32(1), box('url ', u32(1)))),
    stbl);
  const mdia = box('mdia',
    box('mdhd', u32(0), zeros(8), u32(timescale), u32(duration), u16(0x55c4), u16(0)),
    box('hdlr', u32(0), u32(0), text('vide'), zeros(12), text('LyricWave'), [0]),
    minf);
  const trak = box('trak',
    box('tkhd', u32(3), zeros(8), u32(1), u32(0), u32(duration), zeros(8), u16(0), u16(0), u16(0), u16(0),
      MATRIX, u32(width * 0x10000), u32(height * 0x10000)),
    mdia);
  const moov = box('moov',
    box('mvhd', u32(0), zeros(8), u32(timescale), u32(duration), u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(2)),
    trak);

  return [ftyp, mdatHead, ...frames.map((f) => f.data), moov];
}
