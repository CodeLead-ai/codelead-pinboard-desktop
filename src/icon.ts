import { deflateSync } from "node:zlib";

/**
 * The menu bar's and the tray's icons, drawn in code from Pinboard's own mark (the application's
 * icon, assets/icon.svg: white square brackets holding a small board of three columns of cards, one
 * card in the blue to cyan accent, on a navy rounded square):
 *
 * - `template`: the brackets and the cards alone, black on transparent, for the macOS menu bar (the
 *   system turns a template image white on a dark bar);
 * - `color`: the whole mark, for the Windows tray.
 *
 * The application's own icon (the window, the Dock, the packed app) is that SVG itself, made into
 * PNG, ICNS and ICO by `npm run icons` (scripts/icons.mjs).
 *
 * The shapes are the SVG's, in its 1024-unit box. Each pixel is sampled 4 × 4 times.
 */
export type IconStyle = "template" | "color";

type Rgba = [number, number, number, number];

const GROUND_TOP: Rgba = [0x0b, 0x17, 0x30, 255];
const GROUND_BOTTOM: Rgba = [0x05, 0x0b, 0x17, 255];
const WHITE: Rgba = [0xf4, 0xf7, 0xfb, 255];
const ACCENT_FROM: Rgba = [0x1e, 0x5e, 0xff, 255];
const ACCENT_TO: Rgba = [0x4f, 0xd0, 0xff, 255];
const INK: Rgba = [0, 0, 0, 255];

/** A rectangle with rounded corners, by its left, top, width, height and corner radius. */
function inRound(x: number, y: number, left: number, top: number, width: number, height: number, radius: number): boolean {
  if (x < left || x > left + width || y < top || y > top + height) return false;
  const dx = Math.max(left + radius - x, x - (left + width - radius), 0);
  const dy = Math.max(top + radius - y, y - (top + height - radius), 0);
  return dx * dx + dy * dy <= radius * radius;
}

// The brackets: the SVG's paths `M356 256 H252 V768 H356` and its mirror, stroked 80 units wide with square corners.
function inBrackets(x: number, y: number): boolean {
  if (y < 216 || y > 808) return false;
  const arm = y <= 296 || y >= 728;
  const left = (x >= 212 && x <= 292) || (arm && x >= 212 && x <= 356);
  const right = (x >= 732 && x <= 812) || (arm && x >= 668 && x <= 812);
  return left || right;
}

// The cards: three in the first column, one under the accent card in the second, one in the third.
const CARDS: ReadonlyArray<readonly [number, number]> = [[330, 330], [330, 430], [330, 530], [466, 430], [602, 330]];
const ACCENT_CARD: readonly [number, number] = [466, 330];
const inCard = (x: number, y: number, card: readonly [number, number]): boolean => inRound(x, y, card[0], card[1], 92, 84, 16);
const COLUMNS: readonly number[] = [318, 454, 590];

function mix(from: Rgba, to: Rgba, t: number): Rgba {
  const k = Math.min(1, Math.max(0, t));
  return [0, 1, 2, 3].map((index) => from[index]! + (to[index]! - from[index]!) * k) as Rgba;
}

/** The colour of one point of the mark, or undefined where it is transparent. */
function pointOf(style: IconStyle, x: number, y: number): Rgba | undefined {
  const accent = inCard(x, y, ACCENT_CARD);
  const card = CARDS.some((entry) => inCard(x, y, entry));
  if (style === "template") return inBrackets(x, y) || accent || card ? INK : undefined;
  if (!inRound(x, y, 100, 100, 824, 824, 186)) return undefined;
  const ground = mix(GROUND_TOP, GROUND_BOTTOM, (y - 100) / 824);
  if (inBrackets(x, y)) return WHITE;
  // The SVG's accent runs from the bottom left to the top right of its card.
  if (accent) return mix(ACCENT_FROM, ACCENT_TO, ((x - ACCENT_CARD[0]) / 92 + (ACCENT_CARD[1] + 84 - y) / 84) / 2);
  if (card) return mix(ground, WHITE, 0.6);
  if (COLUMNS.some((left) => inRound(x, y, left, 318, 116, 388, 26))) return mix(ground, WHITE, 0.12);
  return ground;
}

/** The part of the 1024-unit box an icon shows: the whole rounded square in colour; the brackets and their cards alone, with a thin margin, as a template. */
function viewOf(style: IconStyle): { x: number; y: number; size: number } {
  return style === "template" ? { x: 196, y: 196, size: 632 } : { x: 100, y: 100, size: 824 };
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
