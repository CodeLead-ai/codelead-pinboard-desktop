import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentsGuide, boardContext, createCard, createCards, initBoard, readBoardConfig } from "@codelead/pinboard/core";
import { startBoardSession } from "../src/boardSession.js";
import { readCounts } from "../src/boardWatch.js";
import { blockText } from "../src/agentWords.js";
import { countsOfClosedBoard } from "../src/closedCounts.js";
import { CommandRecord, commandSetting } from "../src/commandPlace.js";
import { launcherText } from "../src/launcher.js";
import { applyChange, describeChange, firstMessages, guideNamesCodelead, type Change, type SetupContext } from "../src/workspaceSetup.js";
import { WorkspaceStore } from "../src/workspaces.js";
import { pageLocation } from "@codelead/pinboard/server";

const ROBIN = { id: "robin", kind: "person" as const, name: "Robin" };

describe("what the app writes for a workspace, said first and then written as said", () => {
  let base = "";
  let home = "";
  let setup: SetupContext;
  let web = "";
  let dir = "";

  const newWorkspace = (agents: string[], launcher = false): Change => ({
    dir,
    newBoard: { name: "acme", person: ROBIN },
    addWorkspace: { name: "acme", project: { name: "web", folder: web } },
    addAgents: agents,
    writeText: agents.map((agent) => ({ folder: web, agent })),
    launcher
  });

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "pinboard-desktop-setup-"));
    home = path.join(base, "home");
    web = path.join(home, "projects", "web");
    fs.mkdirSync(web, { recursive: true });
    dir = path.join(web, "docs", "pinboard");
    // No folder of the PATH will do and the shell is one the app does not know: the command goes in ~/.local/bin, with the line to copy (commandPlace.test.ts has the other cases).
    const setting = commandSetting({ platform: "linux", home, pathValue: path.join(base, "nowhere"), shell: undefined, candidates: [path.join(home, ".local", "bin"), path.join(home, "bin")] });
    setup = {
      store: new WorkspaceStore(path.join(base, "user-data"), "linux"),
      home,
      platform: "linux",
      command: { setting, text: launcherText({ runtime: "/runtime", cli: "/cli.js", workspaces: "/w.json" }, "linux"), record: new CommandRecord(path.join(base, "user-data")) }
    };
  });
  afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

  it("describes a new workspace exactly, and writes nothing while describing it", () => {
    const preview = describeChange(setup, newWorkspace(["claude", "codex", "codelead", "openclaw"], true));
    expect(preview.problems).toEqual([]);
    expect(preview.items.map((item) => item.kind)).toEqual(["board", "block", "block", "note", "note", "list", "launcher"]);
    expect(preview.items[0]).toMatchObject({ kind: "board", dirShown: "~/projects/web/docs/pinboard", name: "acme", participants: ["Robin (robin, you)", "Claude Code (claude)", "Codex (codex)", "CodeLead (codelead)", "OpenClaw (openclaw)"] });
    expect(preview.items[1]).toMatchObject({ kind: "block", agent: "claude", fileShown: "~/projects/web/CLAUDE.md", change: "create", block: blockText({ id: "claude", workspace: "acme", project: "web", holdsBoard: true, boardFolder: "docs/pinboard" }) });
    expect(preview.items[2]).toMatchObject({ kind: "block", agent: "codex", fileShown: "~/projects/web/AGENTS.md", change: "create" });
    expect(preview.items[3]).toEqual({ kind: "note", text: "Nothing is written for CodeLead: it reads the board by itself." });
    expect(preview.items[4]).toEqual({ kind: "note", text: "Nothing is written for OpenClaw in this version: it takes part as openclaw." });
    expect(preview.items[6]).toMatchObject({ kind: "launcher", plan: { fileShown: "~/.local/bin/pinboard", dirShown: "~/.local/bin", how: "advice" }, state: "missing", current: false, installs: true });
    expect(fs.readdirSync(web)).toEqual([]);
    expect(setup.store.list()).toEqual([]);
    expect(fs.existsSync(path.join(home, ".local"))).toBe(false);
  });

  it("writes what it described: the board with its participants, the notes, the list, the command", () => {
    const applied = applyChange(setup, newWorkspace(["claude", "codex"], true));
    expect(applied.failed).toEqual([]);
    expect(applied.done[0]).toBe("The board, in docs/pinboard.");
    expect(readBoardConfig(dir).config.participants.map((entry) => entry.id)).toEqual(["robin", "claude", "codex"]);
    expect(fs.readFileSync(path.join(dir, "AGENTS.md"), "utf8")).toContain("pinboard check --as <you>");
    expect(fs.readFileSync(path.join(web, "CLAUDE.md"), "utf8")).toBe(`${blockText({ id: "claude", workspace: "acme", project: "web", holdsBoard: true, boardFolder: "docs/pinboard" })}\n`);
    expect(setup.store.find(dir)?.projects).toEqual([{ name: "web", folder: web, createdFiles: ["CLAUDE.md", "AGENTS.md"] }]);
    expect(fs.readFileSync(path.join(home, ".local", "bin", "pinboard"), "utf8")).toContain("pinboard-desktop-launcher");
    expect(firstMessages(setup, dir, [{ folder: web, agent: "claude" }]).map((entry) => entry.text)).toEqual(["Read docs/pinboard/AGENTS.md and check the board as claude: run `pinboard check --as claude`."]);
  });

  it("refuses before writing anything when a board is there already", () => {
    applyChange(setup, newWorkspace([]));
    const again = applyChange(setup, { ...newWorkspace(["claude"]), addWorkspace: undefined });
    expect(again.done).toEqual([]);
    expect(again.failed[0]).toMatch(/There is a board in ~\/projects\/web\/docs\/pinboard already/);
    expect(fs.existsSync(path.join(web, "CLAUDE.md"))).toBe(false);
  });

  it("leaves a file two agents share (a link) to the first, and a note that names another agent as it is", () => {
    fs.writeFileSync(path.join(web, "AGENTS.md"), "# Shared rules\n");
    fs.symlinkSync("AGENTS.md", path.join(web, "CLAUDE.md"));
    const preview = describeChange(setup, newWorkspace(["claude", "codex"]));
    expect(preview.items.filter((item) => item.kind === "block").map((item) => (item.kind === "block" ? [item.agent, item.change] : []))).toEqual([
      ["claude", "append"],
      ["codex", "skip"]
    ]);
    applyChange(setup, newWorkspace(["claude", "codex"]));
    expect(fs.readFileSync(path.join(web, "AGENTS.md"), "utf8")).toContain("Take part as `claude`");
    expect(fs.readFileSync(path.join(web, "AGENTS.md"), "utf8")).not.toContain("Take part as `codex`");
  });

  it("adds a project: the agents' notes go in its own files, with no path of this computer, and removing an agent's note there touches only that file", () => {
    applyChange(setup, newWorkspace(["claude"]));
    const api = path.join(home, "projects", "api");
    fs.mkdirSync(api);
    fs.writeFileSync(path.join(api, "CLAUDE.md"), "# api\n");
    const add: Change = { dir, addProject: { name: "api", folder: api }, writeText: [{ folder: api, agent: "claude" }] };
    expect(describeChange(setup, add).items.map((item) => item.kind)).toEqual(["block", "list"]);
    expect(applyChange(setup, add).failed).toEqual([]);
    const note = blockText({ id: "claude", workspace: "acme", project: "api", holdsBoard: false });
    expect(fs.readFileSync(path.join(api, "CLAUDE.md"), "utf8")).toBe(`# api\n\n${note}\n`);
    expect(note).not.toContain(base);
    expect(firstMessages(setup, dir, [{ folder: api, agent: "claude" }])[0]?.text).toContain("pinboard where");
    const webNote = fs.readFileSync(path.join(web, "CLAUDE.md"), "utf8");
    applyChange(setup, { dir, removeText: [{ folder: api, agent: "claude" }] });
    expect(fs.readFileSync(path.join(api, "CLAUDE.md"), "utf8")).toBe("# api\n");
    expect(fs.readFileSync(path.join(web, "CLAUDE.md"), "utf8")).toBe(webNote);
  });

  it("removes an agent from a workspace: its notes, the files the app made for them alone, and its participant when nothing names it", () => {
    applyChange(setup, newWorkspace(["claude", "codex"]));
    const removal: Change = { dir, removeAgent: "codex", removeText: [{ folder: web, agent: "codex" }] };
    expect(describeChange(setup, removal).items).toEqual([
      { kind: "participant-remove", fileShown: "~/projects/web/docs/pinboard/board.json", name: "Codex (codex)", removes: true },
      { kind: "block-remove", agent: "codex", agentName: "Codex", project: "web", fileShown: "~/projects/web/AGENTS.md", present: true, deletes: true }
    ]);
    applyChange(setup, removal);
    expect(fs.existsSync(path.join(web, "AGENTS.md"))).toBe(false);
    expect(fs.existsSync(path.join(web, "CLAUDE.md"))).toBe(true);
    expect(readBoardConfig(dir).config.participants.map((entry) => entry.id)).toEqual(["robin", "claude"]);
    expect(setup.store.find(dir)?.projects[0]?.createdFiles).toEqual(["CLAUDE.md"]);
  });

  it("keeps telling agents to run pinboard where an older board's guide says codelead board", () => {
    const old = path.join(home, "projects", "old");
    const oldDir = path.join(old, "docs", "codelead", "board");
    initBoard(boardContext({ dir: oldDir, root: old }), { name: "old", participants: [ROBIN], command: "codelead board" });
    expect(guideNamesCodelead(oldDir)).toBe(true);
    setup.store.add({ dir: oldDir, name: "old", project: { name: "old", folder: old } });
    const preview = describeChange(setup, { dir: oldDir, addAgents: ["claude"], writeText: [{ folder: old, agent: "claude" }] });
    const block = preview.items.find((item) => item.kind === "block");
    expect(block?.kind === "block" ? block.block : "").toContain("- Where that AGENTS.md says `codelead board`, run `pinboard`.");
    // The board stays where it is, and the note names its folder there.
    expect(block?.kind === "block" ? block.block : "").toContain("- Read `docs/codelead/board/AGENTS.md` once per session.");
    expect(applyChange(setup, { dir: oldDir, addAgents: ["claude"], writeText: [{ folder: old, agent: "claude" }] }).failed).toEqual([]);
    expect(fs.existsSync(path.join(old, "docs", "pinboard"))).toBe(false);
    expect(firstMessages(setup, oldDir, [{ folder: old, agent: "claude" }]).map((entry) => entry.text)).toEqual(["Read docs/codelead/board/AGENTS.md and check the board as claude: run `pinboard check --as claude`."]);
    applyChange(setup, newWorkspace([]));
    expect(guideNamesCodelead(dir)).toBe(false);
    expect(fs.readFileSync(path.join(oldDir, "AGENTS.md"), "utf8")).toBe(agentsGuide(readBoardConfig(oldDir).config, { command: "codelead board" }));
  });
});

describe("what waits in a workspace whose board is not open", () => {
  let base = "";
  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "pinboard-desktop-closed-"));
  });
  afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

  it("is counted by the package's own code with no server, the same as the board's server counts it, writing nothing the board keeps", async () => {
    const root = path.join(base, "web");
    const dir = path.join(root, "docs", "codelead", "board");
    const ctx = boardContext({ dir, root });
    initBoard(ctx, { name: "acme", participants: [ROBIN, { id: "claude", kind: "agent", name: "Claude Code" }] });
    createCards(ctx, "robin", [{ type: "decision", title: "Pick the hosting", column: "pinned", fields: { ask: "Static or a server? I recommend static." } }], { tagCreator: false });
    createCard(ctx, "claude", { type: "question", title: "Which fonts?", description: "@robin which fonts?" });
    const before = fs.readFileSync(path.join(dir, "events.jsonl"), "utf8");
    const closed = countsOfClosedBoard(dir);
    expect(closed).toEqual({ counts: { addressed: 1, decisions: 1 } });
    expect(fs.readFileSync(path.join(dir, "events.jsonl"), "utf8")).toBe(before);
    expect(fs.readdirSync(path.join(dir, "cursors")).filter((name) => name === "robin.json")).toEqual([]);
    const session = await startBoardSession({ dir, pageDir: pageLocation().dist, log: () => undefined });
    try {
      expect(await readCounts(session.url)).toEqual(closed);
    } finally {
      await session.close();
    }
  });

  it("says why a board cannot be read", () => {
    expect(countsOfClosedBoard(path.join(base, "gone"))).toMatchObject({ problem: expect.stringContaining("There is no folder at") });
    const root = path.join(base, "broken");
    fs.mkdirSync(path.join(root, "docs", "codelead", "board"), { recursive: true });
    fs.writeFileSync(path.join(root, "docs", "codelead", "board", "board.json"), "{");
    expect(countsOfClosedBoard(path.join(root, "docs", "codelead", "board"))).toMatchObject({ problem: expect.stringContaining("cannot be used") });
  });

  it("costs a few milliseconds on a board of 300 cards", () => {
    const root = path.join(base, "big");
    const dir = path.join(root, "docs", "codelead", "board");
    const ctx = boardContext({ dir, root });
    initBoard(ctx, { name: "big", participants: [ROBIN, { id: "claude", kind: "agent", name: "Claude Code" }] });
    for (let batch = 0; batch < 6; batch += 1) {
      createCards(
        ctx,
        "claude",
        Array.from({ length: 50 }, (_, index) => ({ type: index % 10 === 0 ? "question" : "task", title: `Card ${batch * 50 + index}`, description: index % 10 === 0 ? "@robin a question" : "work" })),
        { tagCreator: false }
      );
    }
    countsOfClosedBoard(dir);
    const runs = 5;
    const start = performance.now();
    for (let run = 0; run < runs; run += 1) countsOfClosedBoard(dir);
    const each = (performance.now() - start) / runs;
    console.log(`countsOfClosedBoard on 300 cards: ${each.toFixed(1)} ms each (mean of ${runs}).`);
    expect(countsOfClosedBoard(dir)).toEqual({ counts: { addressed: 30, decisions: 0 } });
    expect(each).toBeLessThan(1000);
  });
});
