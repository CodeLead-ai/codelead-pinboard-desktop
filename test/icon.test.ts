import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { markPixels, markPng } from "../src/icon.js";

const pixel = (pixels: Uint8Array, size: number, x: number, y: number): number[] => [...pixels.slice((y * size + x) * 4, (y * size + x) * 4 + 4)];

describe("the app's icons, drawn from Pinboard's own mark", () => {
  it("draws the menu bar's template in black: the brackets and the cards, on transparent", () => {
    const size = 64;
    const pixels = markPixels(size, "template");
    for (let index = 0; index < size * size; index += 1) expect([pixels[index * 4], pixels[index * 4 + 1], pixels[index * 4 + 2]]).toEqual([0, 0, 0]);
    const at = (x: number, y: number): number => pixel(pixels, size, Math.round(((x - 196) / 632) * size), Math.round(((y - 196) / 632) * size))[3]!;
    // The corners and the gap between the brackets and the cards are transparent.
    expect(pixel(pixels, size, 0, 0)[3]).toBe(0);
    expect(at(512, 760)).toBe(0);
    // The left bracket's upright, its top arm, the right bracket's upright: solid ink.
    expect(at(252, 512)).toBe(255);
    expect(at(320, 256)).toBe(255);
    expect(at(772, 512)).toBe(255);
    // A card of the first column, and the accent card's place.
    expect(at(376, 372)).toBe(255);
    expect(at(512, 372)).toBe(255);
  });

  it("draws the colour mark: the navy rounded square, the white brackets, the accent card, transparent corners", () => {
    const size = 64;
    const pixels = markPixels(size, "color");
    const at = (x: number, y: number): number[] => pixel(pixels, size, Math.round(((x - 100) / 824) * size), Math.round(((y - 100) / 824) * size));
    expect(pixel(pixels, size, 0, 0)[3]).toBe(0);
    expect(at(252, 512)).toEqual([0xf4, 0xf7, 0xfb, 255]);
    // The accent card is blue: more blue than red, and opaque.
    const accent = at(512, 372);
    expect(accent[3]).toBe(255);
    expect(accent[2]!).toBeGreaterThan(200);
    expect(accent[0]!).toBeLessThan(100);
    // The ground under the brackets' feet is the navy.
    const ground = at(512, 860);
    expect(ground[3]).toBe(255);
    expect(ground[2]!).toBeLessThan(0x31);
  });

  it("writes a PNG of the size asked, whose pixels are the drawing's", () => {
    const png = markPng(16, "template");
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(png.subarray(12, 16).toString("ascii")).toBe("IHDR");
    expect(png.readUInt32BE(16)).toBe(16);
    expect(png.readUInt32BE(20)).toBe(16);
    const idat = png.indexOf("IDAT");
    const length = png.readUInt32BE(idat - 4);
    const rows = inflateSync(png.subarray(idat + 4, idat + 4 + length));
    expect(rows.length).toBe((16 * 4 + 1) * 16);
    const pixels = markPixels(16, "template");
    expect([...rows.subarray(1, 1 + 16 * 4)]).toEqual([...pixels.subarray(0, 16 * 4)]);
  });

  it("refuses a size no icon has", () => {
    expect(() => markPixels(0, "color")).toThrow(RangeError);
    expect(() => markPixels(2048, "color")).toThrow(RangeError);
  });
});
