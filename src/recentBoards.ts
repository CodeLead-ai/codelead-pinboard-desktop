import path from "node:path";
import { readJsonFile, writeJsonFile } from "./jsonFile.js";

/**
 * The boards opened before, most recent first, as the app kept them before it had workspaces
 * (`recent-boards.json` in its user-data folder). The app now reads this file once, to make its first
 * list of workspaces (workspaces.ts), and never writes it; `sameFolder` is the app's one rule for two
 * folders being the same.
 */
export interface RecentBoard {
  /** The board folder, absolute. */
  dir: string;
  /** The board's name (board.json's `name`) when it was last opened. */
  name: string;
  /** When it was last opened (UTC). */
  opened: string;
}

/** How many boards the list keeps. */
export const RECENT_LIMIT = 10;

export const RECENT_FILE = "recent-boards.json";

/** Two folders are one board when their absolute paths match (without regard to case on Windows and macOS, whose disks usually ignore it). */
export function sameFolder(left: string, right: string, platform: NodeJS.Platform = process.platform): boolean {
  const a = path.resolve(left);
  const b = path.resolve(right);
  return platform === "win32" || platform === "darwin" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function isRecentBoard(value: unknown): value is RecentBoard {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return typeof entry.dir === "string" && path.isAbsolute(entry.dir) && typeof entry.name === "string" && typeof entry.opened === "string";
}

/** The list as the file holds it; what is not a recent board is left out, and so is a second line for one folder. */
export function parseRecent(value: unknown, platform: NodeJS.Platform = process.platform): RecentBoard[] {
  const list = typeof value === "object" && value !== null && Array.isArray((value as { boards?: unknown }).boards) ? ((value as { boards: unknown[] }).boards) : [];
  const out: RecentBoard[] = [];
  for (const entry of list) {
    if (!isRecentBoard(entry) || out.some((kept) => sameFolder(kept.dir, entry.dir, platform))) continue;
    out.push({ dir: entry.dir, name: entry.name, opened: entry.opened });
    if (out.length === RECENT_LIMIT) break;
  }
  return out;
}

/** The list with a board opened now: first, once, and the oldest dropped beyond the limit. */
export function withBoard(list: RecentBoard[], entry: RecentBoard, platform: NodeJS.Platform = process.platform): RecentBoard[] {
  const fresh = { dir: path.resolve(entry.dir), name: entry.name, opened: entry.opened };
  return [fresh, ...list.filter((kept) => !sameFolder(kept.dir, fresh.dir, platform))].slice(0, RECENT_LIMIT);
}

export function withoutBoard(list: RecentBoard[], dir: string, platform: NodeJS.Platform = process.platform): RecentBoard[] {
  return list.filter((kept) => !sameFolder(kept.dir, dir, platform));
}

/** The recent boards of one user-data folder. */
export class RecentBoards {
  public readonly file: string;

  public constructor(userData: string, private readonly platform: NodeJS.Platform = process.platform) {
    this.file = path.join(userData, RECENT_FILE);
  }

  public list(): RecentBoard[] {
    return parseRecent(readJsonFile(this.file), this.platform);
  }

  public remember(dir: string, name: string, now: Date = new Date()): RecentBoard[] {
    const next = withBoard(this.list(), { dir, name, opened: now.toISOString().replace(/\.\d{3}Z$/, "Z") }, this.platform);
    writeJsonFile(this.file, { schema: "pinboard.desktop.recent/1", boards: next });
    return next;
  }

  public forget(dir: string): RecentBoard[] {
    const next = withoutBoard(this.list(), dir, this.platform);
    writeJsonFile(this.file, { schema: "pinboard.desktop.recent/1", boards: next });
    return next;
  }
}
