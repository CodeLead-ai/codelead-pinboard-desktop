import fs from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { boardContext, initBoard } from "@codelead/pinboard/core";
import { BOARD_FOLDER_WORDS, checkBoardFolder } from "../src/boardFolder.js";

const PEOPLE = [
  { id: "robin", kind: "person" as const, name: "Robin" },
  { id: "claude", kind: "agent" as const, name: "Claude Code" }
];

describe("whether a folder is a board the app can open", () => {
  let base = "";
  let repository = "";
  let board = "";

  beforeAll(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "pinboard-desktop-folder-"));
    repository = path.join(base, "my-app");
    fs.mkdirSync(path.join(repository, ".git"), { recursive: true });
    board = path.join(repository, "docs", "codelead", "board");
    initBoard(boardContext({ dir: board, root: repository }), { name: "my-app-workspace", participants: PEOPLE });
  });
  afterAll(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it("opens the board folder itself", () => {
    expect(checkBoardFolder(board)).toEqual({ ok: true, dir: board, name: "my-app-workspace", person: "robin" });
  });

  it("opens the board a repository holds in docs/codelead/board, where it is (a board made before)", () => {
    expect(checkBoardFolder(repository)).toEqual({ ok: true, dir: board, name: "my-app-workspace", person: "robin" });
  });

  it("opens the board a repository holds in docs/pinboard", () => {
    const other = path.join(base, "storefront");
    fs.mkdirSync(path.join(other, ".git"), { recursive: true });
    const fresh = path.join(other, "docs", "pinboard");
    initBoard(boardContext({ dir: fresh, root: other }), { name: "storefront-workspace", participants: PEOPLE });
    expect(checkBoardFolder(other)).toEqual({ ok: true, dir: fresh, name: "storefront-workspace", person: "robin" });
  });

  it("does not pick one when a folder holds both, and says which they are and how to choose; each board folder itself opens", () => {
    const both = path.join(base, "both");
    fs.mkdirSync(path.join(both, ".git"), { recursive: true });
    const fresh = path.join(both, "docs", "pinboard");
    const earlier = path.join(both, "docs", "codelead", "board");
    initBoard(boardContext({ dir: fresh, root: both }), { name: "new", participants: PEOPLE });
    initBoard(boardContext({ dir: earlier, root: both }), { name: "old", participants: PEOPLE });
    expect(checkBoardFolder(both)).toEqual({
      ok: false,
      kind: "two-boards",
      reason: `${both} holds two boards, in docs/pinboard and docs/codelead/board. The app opens one board per workspace and does not pick one by itself. Choose the folder of the board you want (docs/pinboard or docs/codelead/board inside it) with Add an existing folder. To stop this question, keep one board: move the folder of the other out of the project.`
    });
    expect(checkBoardFolder(fresh)).toMatchObject({ ok: true, dir: fresh, name: "new" });
    expect(checkBoardFolder(earlier)).toMatchObject({ ok: true, dir: earlier, name: "old" });
  });

  it("refuses a folder with no board, and says what a board folder holds", () => {
    const empty = path.join(base, "empty");
    fs.mkdirSync(empty);
    const checked = checkBoardFolder(empty);
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    // The one refusal after which the app offers to create a board there (newBoard.ts).
    expect(checked.kind).toBe("no-board");
    expect(checked.reason).toBe(`${empty} is not a board folder: there is no board.json in it, nor in its docs/pinboard or docs/codelead/board. ${BOARD_FOLDER_WORDS}`);
    expect(BOARD_FOLDER_WORDS).toContain("`pinboard init` makes one, in docs/pinboard of a repository.");
    expect(checked.reason).toContain("A board folder holds board.json, with AGENTS.md, events.jsonl and the items folder beside it.");
  });

  it("refuses a folder inside a repository that is not the board (it does not look upwards)", () => {
    const inside = path.join(repository, "src");
    fs.mkdirSync(inside, { recursive: true });
    expect(checkBoardFolder(inside).ok).toBe(false);
  });

  it("refuses what is not a folder", () => {
    const file = path.join(base, "notes.txt");
    fs.writeFileSync(file, "notes\n");
    for (const target of [file, path.join(base, "missing")]) {
      const checked = checkBoardFolder(target);
      expect(checked.ok).toBe(false);
      if (!checked.ok) expect([checked.kind, checked.reason]).toEqual(["no-folder", expect.stringMatching(/^There is no folder at /)]);
    }
  });

  it("refuses a board.json the core cannot read, in the core's words", () => {
    const broken = path.join(base, "broken");
    fs.mkdirSync(broken);
    fs.writeFileSync(path.join(broken, "board.json"), "{ \"schema\": \"something/9\" }\n");
    const checked = checkBoardFolder(broken);
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect([checked.kind, checked.reason]).toEqual(["unusable", expect.stringMatching(/^The board\.json in .+ cannot be used: "schema" is "something\/9"; this board reads "codelead\.board\/1"/)]);
  });

  it("refuses a board with no person, in the server's words (the page writes as the board's person)", () => {
    const agentsOnly = path.join(base, "agents-only");
    initBoard(boardContext({ dir: agentsOnly, root: base }), { name: "agents", participants: PEOPLE });
    const file = path.join(agentsOnly, "board.json");
    const config = JSON.parse(fs.readFileSync(file, "utf8")) as { participants: Array<{ kind: string }> };
    config.participants = config.participants.filter((participant) => participant.kind !== "person");
    fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
    const checked = checkBoardFolder(agentsOnly);
    expect(checked.ok).toBe(false);
    if (!checked.ok) expect([checked.kind, checked.reason]).toEqual(["no-person", expect.stringMatching(/the board has no person among its participants/)]);
  });
});
