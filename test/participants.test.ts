import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentsGuide, boardContext, checkBoard, createCard, initBoard, readBoardConfig, validateBoard, type BoardContext } from "@codelead/pinboard/core";
import { addParticipants, guideCommand, removeParticipant, renameBoard, whyParticipantStays } from "../src/participants.js";

describe("an agent joining and leaving a board", () => {
  let base = "";
  let ctx: BoardContext;
  const guide = (): string => fs.readFileSync(path.join(ctx.dir, "AGENTS.md"), "utf8");
  const ids = (): string[] => readBoardConfig(ctx.dir).config.participants.map((entry) => entry.id);

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), "pinboard-desktop-participants-"));
    const root = path.join(base, "web");
    ctx = boardContext({ dir: path.join(root, "docs", "codelead", "board"), root });
    initBoard(ctx, { name: "acme", participants: [{ id: "robin", kind: "person", name: "Robin" }, { id: "claude", kind: "agent", name: "Claude Code" }] });
  });
  afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

  it("adds participants through the core's reader and writer, once, and the board stays valid", () => {
    expect(addParticipants(ctx, [{ id: "codex", kind: "agent", name: "Codex" }, { id: "claude", kind: "agent", name: "Claude Code" }]).added).toEqual(["codex"]);
    expect(ids()).toEqual(["robin", "claude", "codex"]);
    expect(addParticipants(ctx, [{ id: "codex", kind: "agent", name: "Codex" }])).toEqual({ added: [], guide: "unchanged" });
    expect(validateBoard(ctx).problems).toEqual([]);
  });

  it("writes AGENTS.md again when it is still the package's text, naming the same command: CodeLead's section comes with codelead", () => {
    expect(guideCommand(guide(), readBoardConfig(ctx.dir).config)).toBe("pinboard");
    expect(guide()).not.toContain("## CodeLead on the board");
    expect(addParticipants(ctx, [{ id: "codelead", kind: "agent", name: "CodeLead" }]).guide).toBe("written");
    expect(guide()).toContain("## CodeLead on the board");
    expect(guide()).toBe(agentsGuide(readBoardConfig(ctx.dir).config));
  });

  it("writes a guide of an earlier edition again under the command it named: a pinboard guide that named codelead board on every board becomes today's, which does not", () => {
    const config = readBoardConfig(ctx.dir).config;
    const before = agentsGuide(config).replace(
      "(`pinboard --help`).\n",
      "(`pinboard --help`).\nThe same commands may be installed under another program's name, as `codelead board …`: when one\nname is not found, try the other.\n"
    );
    expect(before).not.toBe(agentsGuide(config));
    fs.writeFileSync(path.join(ctx.dir, "AGENTS.md"), before);
    expect(guideCommand(before, config)).toBe("pinboard");
    expect(addParticipants(ctx, [{ id: "codex", kind: "agent", name: "Codex" }]).guide).toBe("written");
    expect(guide()).toBe(agentsGuide(readBoardConfig(ctx.dir).config));
    expect(guide()).toContain("pinboard check --as <you>");
    expect(guide()).not.toMatch(/codelead/i);
  });

  it("keeps a guide naming CodeLead's commands under that name, and leaves a guide someone changed as it is", () => {
    fs.writeFileSync(path.join(ctx.dir, "AGENTS.md"), agentsGuide(readBoardConfig(ctx.dir).config, { command: "codelead board" }));
    addParticipants(ctx, [{ id: "codex", kind: "agent", name: "Codex" }]);
    expect(guide()).toContain("codelead board check --as <you>");
    fs.writeFileSync(path.join(ctx.dir, "AGENTS.md"), "# Our own rules\n");
    expect(addParticipants(ctx, [{ id: "openclaw", kind: "agent", name: "OpenClaw" }]).guide).toBe("kept");
    expect(guide()).toBe("# Our own rules\n");
  });

  it("takes an agent off the board when nothing on the board names it", () => {
    addParticipants(ctx, [{ id: "codex", kind: "agent", name: "Codex" }]);
    expect(whyParticipantStays(ctx, "codex")).toBeUndefined();
    expect(removeParticipant(ctx, "codex")).toMatchObject({ removed: true });
    expect(ids()).toEqual(["robin", "claude"]);
    expect(validateBoard(ctx).problems).toEqual([]);
  });

  it("keeps an agent that wrote on the board, or that a comment addresses, or that checked it: the history is never rewritten", () => {
    createCard(ctx, "claude", { type: "question", title: "Which port?", description: "@robin 3000 or 5173?" });
    expect(removeParticipant(ctx, "claude")).toEqual({ removed: false, stays: "it wrote on the board", guide: "unchanged" });
    addParticipants(ctx, [{ id: "codex", kind: "agent", name: "Codex" }]);
    createCard(ctx, "robin", { type: "task", title: "Review", description: "@codex please look" });
    expect(whyParticipantStays(ctx, "codex")).toBe("a comment on the board is addressed to it");
    addParticipants(ctx, [{ id: "openclaw", kind: "agent", name: "OpenClaw" }]);
    checkBoard(ctx, { as: "openclaw", ack: true });
    expect(whyParticipantStays(ctx, "openclaw")).toBe("it has checked the board already");
    expect(ids()).toEqual(["robin", "claude", "codex", "openclaw"]);
    expect(validateBoard(ctx).problems).toEqual([]);
  });

  it("never takes off a person", () => {
    expect(removeParticipant(ctx, "robin")).toMatchObject({ removed: false });
    expect(ids()).toContain("robin");
  });

  it("renames the board in board.json, through the core's writer", () => {
    expect(renameBoard(ctx, "acme web")).toBe(true);
    expect(readBoardConfig(ctx.dir).config.name).toBe("acme web");
    expect(renameBoard(ctx, "acme web")).toBe(false);
  });
});
