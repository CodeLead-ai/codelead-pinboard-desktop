import fs from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseRecent, RECENT_FILE, RECENT_LIMIT, RecentBoards, sameFolder, withBoard } from "../src/recentBoards.js";

const at = (dir: string, name = path.basename(dir), opened = "2026-11-24T10:00:00Z") => ({ dir: path.resolve(dir), name, opened });

describe("the recent boards", () => {
  let userData = "";

  beforeEach(async () => {
    userData = await mkdtemp(path.join(os.tmpdir(), "pinboard-desktop-recent-"));
  });
  afterEach(async () => {
    await rm(userData, { recursive: true, force: true });
  });

  it("puts the board opened now first, once", () => {
    const list = [at("/b/one"), at("/b/two"), at("/b/three")];
    expect(withBoard(list, at("/b/two", "two", "2026-11-25T08:00:00Z"), "linux").map((entry) => entry.dir)).toEqual([path.resolve("/b/two"), path.resolve("/b/one"), path.resolve("/b/three")]);
  });

  it("keeps the last ten", () => {
    let list = [] as ReturnType<typeof at>[];
    for (let index = 0; index < 14; index += 1) list = withBoard(list, at(`/b/${index}`), "linux");
    expect(list).toHaveLength(RECENT_LIMIT);
    expect(list[0]!.dir).toBe(path.resolve("/b/13"));
    expect(list[RECENT_LIMIT - 1]!.dir).toBe(path.resolve("/b/4"));
  });

  it("takes one folder written in two cases as one board where the disk ignores case", () => {
    expect(sameFolder("/Boards/One", "/boards/one", "darwin")).toBe(true);
    expect(sameFolder("C:\\Boards\\One", "c:\\boards\\one", "win32")).toBe(true);
    expect(sameFolder("/Boards/One", "/boards/one", "linux")).toBe(false);
  });

  it("reads only what a recent board is, and a file that is not JSON as no list", () => {
    expect(parseRecent({ boards: [at("/b/one"), { dir: "relative/path", name: "x", opened: "t" }, { dir: "/b/two" }, at("/b/one"), "text"] }, "linux")).toEqual([at("/b/one")]);
    expect(parseRecent(undefined)).toEqual([]);
    fs.writeFileSync(path.join(userData, RECENT_FILE), "{ not json", "utf8");
    expect(new RecentBoards(userData).list()).toEqual([]);
  });

  it("is kept in the app's user-data folder: remembered, listed, forgotten", () => {
    const recent = new RecentBoards(userData, "linux");
    recent.remember("/b/one", "one", new Date("2026-11-24T10:00:00.123Z"));
    recent.remember("/b/two", "two", new Date("2026-11-25T08:00:00Z"));
    expect(recent.file).toBe(path.join(userData, RECENT_FILE));
    expect(recent.list()).toEqual([at("/b/two", "two", "2026-11-25T08:00:00Z"), at("/b/one", "one", "2026-11-24T10:00:00Z")]);
    expect(recent.forget("/b/two").map((entry) => entry.name)).toEqual(["one"]);
    expect(new RecentBoards(userData, "linux").list().map((entry) => entry.name)).toEqual(["one"]);
    // Only the list's own file is written there, and no temporary file is left behind.
    expect(fs.readdirSync(userData)).toEqual([RECENT_FILE]);
  });
});
