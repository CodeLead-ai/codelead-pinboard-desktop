import fs from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isBoardRefusal } from "@codelead/pinboard/core";
import { checkBoardFolder } from "../src/boardFolder.js";
import { boardOffer, CANCEL_BUTTON, CREATE_BUTTON, createBoard } from "../src/newBoard.js";

describe("a new board in a folder that has none", () => {
  let base = "";

  beforeAll(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "pinboard-desktop-new-"));
  });
  afterAll(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it("says in the dialog what will be written, and where", () => {
    const folder = path.join(base, "my-app");
    const offer = boardOffer(folder, "robin");
    expect(offer.dir).toBe(path.join(folder, "docs", "codelead", "board"));
    expect(offer.name).toBe("my-app-workspace");
    expect(offer.message).toBe("Create a board in this folder?");
    expect(offer.buttons).toEqual([CREATE_BUTTON, CANCEL_BUTTON]);
    expect(offer.detail).toBe(
      [
        `There is no board in ${folder} yet. Pinboard can create one there.`,
        "",
        "It writes one new folder, docs/codelead/board, inside the folder you chose. In it: board.json, AGENTS.md, events.jsonl, .gitignore, and the empty folders items and cursors. Nothing else is changed, and a file that is already there is kept as it is.",
        "",
        "The board will be called my-app-workspace. You are its person (robin). Claude Code (claude) is its agent. You can change these later in board.json."
      ].join("\n")
    );
  });

  it("takes this computer's user as the person and the package's default agent", () => {
    const offer = boardOffer(path.join(base, "x"), "Robin Smith");
    expect(offer.participants).toEqual([
      { id: "robin-smith", kind: "person", name: "Robin-smith" },
      { id: "claude", kind: "agent", name: "Claude Code" }
    ]);
    // Without a name given, the user of this computer, as `pinboard init` takes it.
    expect(boardOffer(path.join(base, "x")).participants[0]!.id).toMatch(/^[a-z0-9][a-z0-9._-]*$/);
  });

  it("creates the board the offer describes, which the app then opens", () => {
    const folder = path.join(base, "fresh");
    fs.mkdirSync(folder);
    expect(checkBoardFolder(folder)).toMatchObject({ ok: false, kind: "no-board" });
    const offer = boardOffer(folder, "robin");
    expect(createBoard(offer).sort()).toEqual([".gitignore", "AGENTS.md", "board.json", "cursors/", "events.jsonl", "items/"]);
    expect(fs.readdirSync(folder)).toEqual(["docs"]);
    expect(fs.readdirSync(offer.dir).sort()).toEqual([".gitignore", "AGENTS.md", "board.json", "cursors", "events.jsonl", "items"]);
    expect(checkBoardFolder(folder)).toEqual({ ok: true, dir: offer.dir, name: "fresh-workspace", person: "robin" });
    const config = JSON.parse(fs.readFileSync(path.join(offer.dir, "board.json"), "utf8")) as { name: string; participants: unknown[] };
    expect(config.name).toBe("fresh-workspace");
    expect(config.participants).toEqual(offer.participants);
  });

  it("keeps a file that is already where the board goes", () => {
    const folder = path.join(base, "with-notes");
    const dir = path.join(folder, "docs", "codelead", "board");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "AGENTS.md"), "my own notes\n");
    expect(createBoard(boardOffer(folder, "robin"))).not.toContain("AGENTS.md");
    expect(fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8")).toBe("my own notes\n");
    expect(checkBoardFolder(folder).ok).toBe(true);
  });

  it("refuses, in the core's words, when a board is there already, and writes nothing", () => {
    const folder = path.join(base, "fresh");
    const before = fs.readFileSync(path.join(folder, "docs", "codelead", "board", "board.json"), "utf8");
    let refusal: unknown;
    try {
      createBoard(boardOffer(folder, "someone-else"));
    } catch (error) {
      refusal = error;
    }
    expect(isBoardRefusal(refusal)).toBe(true);
    expect((refusal as Error).message).toMatch(/^A board is already at .+ \(board\.json is there\); nothing was written\.$/);
    expect(fs.readFileSync(path.join(folder, "docs", "codelead", "board", "board.json"), "utf8")).toBe(before);
  });
});
