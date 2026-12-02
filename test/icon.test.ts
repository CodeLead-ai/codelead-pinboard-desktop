import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { markPixels, markPng } from "../src/icon.js";

const pixel = (pixels: Uint8Array, size: number, x: number, y: number): number[] => [...pixels.slice((y * size + x) * 4, (y * size + x) * 4 + 4)];

describe("the app's icons, drawn from the page's mark", () => {
  it("draws the menu bar's template in black, on transparent corners", () => {
    const size = 32;
    const pixels = markPixels(size, "template");
    for (let index = 0; index < size * size; index += 1) expect([pixels[index * 4], pixels[index * 4 + 1], pixels[index * 4 + 2]]).toEqual([0, 0, 0]);
    expect(pixel(pixels, size, 0, 0)[3]).toBe(0);
    expect(pixel(pixels, size, size - 1, size - 1)[3]).toBe(0);
    // The upright of the "L" (the favicon's x 56–68) is solid ink.
    const column = Math.round(((62 - 15.5) / 76) * size);
    expect(pixel(pixels, size, column, Math.round(((50 - 12) / 76) * size))[3]).toBe(255);
  });

  it("draws the colour mark: the dark disc, the white L, transparent outside the disc", () => {
    const size = 64;
    const pixels = markPixels(size, "color");
    expect(pixel(pixels, size, 0, 0)[3]).toBe(0);
    expect(pixel(pixels, size, 32, 8)).toEqual([0x05, 0x0b, 0x17, 255]);
    expect(pixel(pixels, size, Math.round(0.62 * size), Math.round(0.4 * size))).toEqual([0xf4, 0xf7, 0xfb, 255]);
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
