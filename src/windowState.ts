/**
 * The window's remembered size and place: kept when it moves or is resized, used again at the next
 * start when it still shows on one of the screens there are now (a screen unplugged since must not
 * leave the window out of sight), else the default size in the middle of the main screen.
 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowState {
  bounds: Rect;
  maximized: boolean;
}

export interface Placement {
  /** x and y are absent when the window is to be centred. */
  bounds: { width: number; height: number; x?: number; y?: number };
  maximized: boolean;
}

export const DEFAULT_SIZE = { width: 1320, height: 860 };
export const MIN_SIZE = { width: 640, height: 480 };

/** How much of the window must be on a screen, its top edge included, for its place to be kept. */
const VISIBLE = { width: 160, height: 80 };

function isRect(value: unknown): value is Rect {
  if (typeof value !== "object" || value === null) return false;
  const rect = value as Record<string, unknown>;
  return ["x", "y", "width", "height"].every((key) => typeof rect[key] === "number" && Number.isFinite(rect[key]));
}

export function parseWindowState(value: unknown): WindowState | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const entry = value as Record<string, unknown>;
  if (!isRect(entry.bounds) || entry.bounds.width <= 0 || entry.bounds.height <= 0) return undefined;
  const { x, y, width, height } = entry.bounds;
  return { bounds: { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }, maximized: entry.maximized === true };
}

function overlap(a: Rect, b: Rect): { width: number; height: number } {
  return {
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
  };
}

function clampSize(size: { width: number; height: number }, area: Rect | undefined): { width: number; height: number } {
  const width = Math.max(MIN_SIZE.width, Math.min(size.width, area?.width ?? size.width));
  const height = Math.max(MIN_SIZE.height, Math.min(size.height, area?.height ?? size.height));
  return { width, height };
}

/**
 * Where the window opens, given what was kept and the screens' work areas (the first is the main
 * screen). The kept place is used when the window's top edge is on a screen and enough of it shows
 * there; its size never exceeds that screen.
 */
export function windowPlacement(saved: WindowState | undefined, workAreas: Rect[]): Placement {
  const main = workAreas[0];
  if (saved) {
    const { bounds } = saved;
    const home = workAreas.find((area) => {
      const seen = overlap(bounds, area);
      const topOnScreen = bounds.y >= area.y && bounds.y < area.y + area.height - VISIBLE.height / 2;
      return topOnScreen && seen.width >= Math.min(VISIBLE.width, bounds.width) && seen.height >= Math.min(VISIBLE.height, bounds.height);
    });
    if (home) {
      const size = clampSize(bounds, home);
      // Wholly inside its screen: a window left half off the edge comes back in whole.
      const x = Math.min(Math.max(bounds.x, home.x), home.x + home.width - size.width);
      const y = Math.min(Math.max(bounds.y, home.y), home.y + home.height - size.height);
      return { bounds: { ...size, x, y }, maximized: saved.maximized };
    }
    return { bounds: clampSize(bounds, main), maximized: saved.maximized };
  }
  return { bounds: clampSize(DEFAULT_SIZE, main), maximized: false };
}
