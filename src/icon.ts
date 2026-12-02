import { deflateSync } from "node:zlib";

/**
 * The menu bar's and the tray's icons, drawn in code from the Pinboard page's own mark (the
 * package's src/page/public/favicon.svg: a dark disc, a blue "C" and a white "L"):
 *
 * - `template`: the "C" and the "L" alone, black on transparent, for the macOS menu bar (the system
 *   turns a template image white on a dark bar);
 * - `color`: the whole mark, for the Windows tray.
 *
 * The application's own icon (the window, the Dock, the packed app) is another drawing:
 * assets/icon.svg, made into PNG, ICNS and ICO by `npm run icons` (scripts/icons.mjs).
 *
 * The shapes are the favicon's, in its 100-unit box. Each pixel is sampled 4 × 4 times.
 */
export type IconStyle = "template" | "color";

type Rgba = [number, number, number, number];

const DISC: Rgba = [0x05, 0x0b, 0x17, 255];
const L_FILL: Rgba = [0xf4, 0xf7, 0xfb, 255];
const BAR: Rgba = [0x4f, 0xd0, 0xff, 255];
const C_FROM: Rgba = [0x1e, 0x5e, 0xff, 255];
const C_TO: Rgba = [0x4f, 0xd0, 0xff, 255];
const INK: Rgba = [0, 0, 0, 255];

// The "C": the favicon's arc `M62 30 A26 26 0 1 0 62 70`, radius 26, its centre where both ends lie on
// the circle (16.61 units left of the chord), stroked 12 units wide with flat ends.
const C_CENTER = { x: 62 - Math.sqrt(26 * 26 - 20 * 20), y: 50 };
const C_OPEN = Math.atan2(20, 62 - C_CENTER.x);

function inC(x: number, y: number): boolean {
  const dx = x - C_CENTER.x;
  const dy = y - C_CENTER.y;
  const distance = Math.hypot(dx, dy);
  return distance >= 20 && distance <= 32 && Math.abs(Math.atan2(dy, dx)) >= C_OPEN;
}

function inL(x: number, y: number): boolean {
  return (x >= 56 && x <= 68 && y >= 24 && y <= 76) || (x >= 56 && x <= 88 && y >= 66 && y <= 76);
}

function inBar(x: number, y: number): boolean {
  return x >= 36 && x <= 48 && y >= 53 && y <= 57;
}

function inDisc(x: number, y: number): boolean {
  return Math.hypot(x - 50, y - 50) <= 49;
}

function mix(from: Rgba, to: Rgba, t: number): Rgba {
  const k = Math.min(1, Math.max(0, t));
  return [0, 1, 2, 3].map((index) => from[index]! + (to[index]! - from[index]!) * k) as Rgba;
}

/** The colour of one point of the mark, or undefined where it is transparent. */
function pointOf(style: IconStyle, x: number, y: number): Rgba | undefined {
  if (style === "template") return inBar(x, y) || inL(x, y) || inC(x, y) ? INK : undefined;
  if (inBar(x, y)) return BAR;
  if (inL(x, y)) return L_FILL;
  // The favicon's gradient runs from the bottom left to the top right of the "C".
  if (inC(x, y)) return mix(C_FROM, C_TO, ((x - 19) / 44 + (82 - y) / 64) / 2);
  return inDisc(x, y) ? DISC : undefined;
}

/** The part of the 100-unit box an icon shows: the whole disc in colour; the letters alone, centred, as a template. */
function viewOf(style: IconStyle): { x: number; y: number; size: number } {
  return style === "template" ? { x: 15.5, y: 12, size: 76 } : { x: 0, y: 0, size: 100 };
}

/** The mark as RGBA pixels, `size` × `size`. */
export function markPixels(size: number, style: IconStyle): Uint8Array {
  if (!Number.isInteger(size) || size < 1 || size > 1024) throw new RangeError(`An icon is 1 to 1024 pixels wide, not ${size}.`);
  const view = viewOf(style);
  const samples = 4;
  const pixels = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const x = view.x + ((column + (sx + 0.5) / samples) / size) * view.size;
          const y = view.y + ((row + (sy + 0.5) / samples) / size) * view.size;
          const point = pointOf(style, x, y);
          if (!point) continue;
          const alpha = point[3] / 255;
          r += point[0] * alpha;
          g += point[1] * alpha;
          b += point[2] * alpha;
          a += alpha;
        }
      }
      const at = (row * size + column) * 4;
      if (a > 0) {
        pixels[at] = Math.round(r / a);
        pixels[at + 1] = Math.round(g / a);
        pixels[at + 2] = Math.round(b / a);
      }
      pixels[at + 3] = Math.round((a / (samples * samples)) * 255);
    }
  }
  return pixels;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** RGBA pixels as a PNG file. */
export function encodePng(pixels: Uint8Array, width: number, height: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bits per channel
  header[9] = 6; // RGBA
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let row = 0; row < height; row += 1) {
    rows[row * (width * 4 + 1)] = 0; // no filter
    Buffer.from(pixels.buffer, pixels.byteOffset + row * width * 4, width * 4).copy(rows, row * (width * 4 + 1) + 1);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", new Uint8Array(0))]);
}

export function markPng(size: number, style: IconStyle): Buffer {
  return encodePng(markPixels(size, style), size, size);
}
