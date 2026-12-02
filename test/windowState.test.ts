import { describe, expect, it } from "vitest";
import { DEFAULT_SIZE, MIN_SIZE, parseWindowState, windowPlacement } from "../src/windowState.js";

const LAPTOP = { x: 0, y: 25, width: 1512, height: 920 };
const MONITOR = { x: 1512, y: -300, width: 2560, height: 1415 };

describe("the window's remembered size and place", () => {
  it("opens at the default size, centred, the first time", () => {
    expect(windowPlacement(undefined, [LAPTOP])).toEqual({ bounds: { width: DEFAULT_SIZE.width, height: DEFAULT_SIZE.height }, maximized: false });
  });

  it("fits the default size to a small screen", () => {
    expect(windowPlacement(undefined, [{ x: 0, y: 0, width: 1024, height: 700 }]).bounds).toEqual({ width: 1024, height: 700 });
  });

  it("opens where it was when that place is on a screen there is now", () => {
    const saved = { bounds: { x: 1700, y: -100, width: 1600, height: 1000 }, maximized: false };
    expect(windowPlacement(saved, [LAPTOP, MONITOR])).toEqual({ bounds: saved.bounds, maximized: false });
  });

  it("keeps it maximized when it was", () => {
    const saved = { bounds: { x: 100, y: 100, width: 900, height: 700 }, maximized: true };
    expect(windowPlacement(saved, [LAPTOP]).maximized).toBe(true);
  });

  it("brings it back, centred on the main screen, when its screen is gone", () => {
    const saved = { bounds: { x: 1700, y: -100, width: 1600, height: 1000 }, maximized: false };
    expect(windowPlacement(saved, [LAPTOP])).toEqual({ bounds: { width: 1512, height: 920 }, maximized: false });
  });

  it("does not keep a place whose top edge is off every screen (the title bar out of reach)", () => {
    const saved = { bounds: { x: 100, y: -500, width: 900, height: 700 }, maximized: false };
    expect(windowPlacement(saved, [LAPTOP]).bounds).toEqual({ width: 900, height: 700 });
  });

  it("brings a window half off the edge wholly back onto its screen, shrunk to fit it when needed", () => {
    const saved = { bounds: { x: 1300, y: 100, width: 900, height: 2000 }, maximized: false };
    expect(windowPlacement(saved, [LAPTOP]).bounds).toEqual({ x: 612, y: 25, width: 900, height: 920 });
  });

  it("never makes it smaller than the least the page is laid out for", () => {
    const saved = { bounds: { x: 10, y: 40, width: 200, height: 100 }, maximized: false };
    expect(windowPlacement(saved, [LAPTOP]).bounds).toMatchObject({ width: MIN_SIZE.width, height: MIN_SIZE.height });
  });

  it("reads what was kept, and nothing from a file that holds something else", () => {
    expect(parseWindowState({ bounds: { x: 1.4, y: 2.6, width: 800, height: 600 }, maximized: true })).toEqual({ bounds: { x: 1, y: 3, width: 800, height: 600 }, maximized: true });
    expect(parseWindowState({ bounds: { x: 0, y: 0, width: 800 } })).toBeUndefined();
    expect(parseWindowState({ bounds: { x: 0, y: 0, width: -1, height: 600 } })).toBeUndefined();
    expect(parseWindowState({ bounds: { x: "0", y: 0, width: 800, height: 600 } })).toBeUndefined();
    expect(parseWindowState(null)).toBeUndefined();
  });
});
