import { describe, expect, it } from "vitest";
import { blockBody, blockText, BLOCK_END, BLOCK_START, codeleadFirstCommand, WHAT_THE_APP_DOES, WHERE_TO_PASTE } from "../src/agentWords.js";
import { AGENTS, agentOf, blockFileOf, NOT_AVAILABLE, offeredAgents, offers, sendFirstMessage } from "../src/agents.js";

const atBoard = { workspace: "acme", project: "web", holdsBoard: true, boardDir: "/somewhere/web/docs/pinboard", boardFolder: "docs/pinboard" };
const elsewhere = { ...atBoard, project: "api", holdsBoard: false };

describe("the agents, as data", () => {
  it("knows four agents, each with an id, a name, a kind of setup and a line on what the app does", () => {
    expect(AGENTS.map((agent) => [agent.id, agent.name, agent.setup.kind])).toEqual([
      ["claude", "Claude Code", "file-block"],
      ["codex", "Codex", "file-block"],
      ["codelead", "CodeLead", "native"],
      ["openclaw", "OpenClaw", "participant-only"]
    ]);
    for (const agent of AGENTS) {
      expect(agent.does).toBe(WHAT_THE_APP_DOES[agent.id as keyof typeof WHAT_THE_APP_DOES]);
      expect(agent.first(atBoard).where).toBe(WHERE_TO_PASTE[agent.id as keyof typeof WHERE_TO_PASTE]);
    }
    expect(new Set(AGENTS.map((agent) => agent.id)).size).toBe(AGENTS.length);
  });

  it("writes Claude Code's note in CLAUDE.md and Codex's in the root AGENTS.md, and nothing for CodeLead or OpenClaw", () => {
    expect(AGENTS.map((agent) => blockFileOf(agent))).toEqual(["CLAUDE.md", "AGENTS.md", undefined, undefined]);
    expect(agentOf("codex")?.name).toBe("Codex");
    expect(agentOf("someone")).toBeUndefined();
  });

  it("gives each agent its first message for a project: the board's guide where the board is, `pinboard where` elsewhere", () => {
    expect(agentOf("claude")!.first(atBoard)).toEqual({
      agent: "claude",
      agentName: "Claude Code",
      project: "web",
      kind: "message",
      text: "Read docs/pinboard/AGENTS.md and check the board as claude: run `pinboard check --as claude`.",
      where: "Paste it in Claude Code, in a session started in this project's folder."
    });
    // A board made before, in docs/codelead/board, is named where it is.
    expect(agentOf("claude")!.first({ ...atBoard, boardDir: "/somewhere/web/docs/codelead/board", boardFolder: "docs/codelead/board" }).text).toBe(
      "Read docs/codelead/board/AGENTS.md and check the board as claude: run `pinboard check --as claude`."
    );
    expect(agentOf("openclaw")!.first(elsewhere).text).toBe("Run `pinboard where`, read the AGENTS.md in the folder it prints, and check the board as openclaw: run `pinboard check --as openclaw`.");
  });

  it("gives CodeLead a command to run, which names the board where the project does not hold it", () => {
    expect(agentOf("codelead")!.first(atBoard)).toMatchObject({ kind: "command", text: "codelead board check --as codelead" });
    expect(codeleadFirstCommand({ id: "codelead", workspace: "acme", project: "api", holdsBoard: false }, atBoard.boardDir, "darwin")).toBe('codelead board check --as codelead --board "$(pinboard where)"');
    expect(codeleadFirstCommand({ id: "codelead", workspace: "acme", project: "api", holdsBoard: false }, "C:\\work\\web\\docs\\codelead\\board", "win32")).toBe('codelead board check --as codelead --board "C:\\work\\web\\docs\\codelead\\board"');
  });

  it("cannot send a first message by itself yet: every kind says it is not available, and nothing starts", () => {
    for (const agent of AGENTS) expect(sendFirstMessage(agent, agent.first(atBoard), "/somewhere/web")).toEqual({ sent: false, reason: NOT_AVAILABLE });
  });
});

describe("the note an agent reads at the start of a session", () => {
  it("sits between the two marker lines and names the workspace, the project, the agent and the commands", () => {
    const text = blockText({ id: "codex", workspace: "acme", project: "web", holdsBoard: true, boardFolder: "docs/pinboard" });
    expect(text.split("\n")[0]).toBe(BLOCK_START);
    expect(text.split("\n").at(-1)).toBe(BLOCK_END);
    expect(text).toContain('This project, `web`, is part of the Pinboard workspace "acme"');
    expect(text).toContain("- Read `docs/pinboard/AGENTS.md` once per session.");
    // A board made before keeps its folder in the note: the note an earlier version wrote reads the same, and stays as it is.
    expect(blockText({ id: "codex", workspace: "acme", project: "web", holdsBoard: true, boardFolder: "docs/codelead/board" })).toContain("- Read `docs/codelead/board/AGENTS.md` once per session.");
    expect(text).toContain("- Take part as `codex`.");
    expect(text).toContain("- Run `pinboard check --as codex` at the start of a session and whenever the person asks.");
    expect(text).toContain("- Tag the cards about this project `repo:web` (`pinboard new … --tag repo:web`).");
  });

  it("holds no path of this computer: in a project without the board it sends the agent to `pinboard where`", () => {
    const text = blockBody({ id: "claude", workspace: "acme", project: "api", holdsBoard: false });
    expect(text).toContain("Run `pinboard where`: it prints the board's folder.");
    // No absolute path (a word starting with "/" or a drive letter), and no path under a home folder.
    expect(text).not.toMatch(/(^|[\s`"(])(\/[A-Za-z]|[A-Za-z]:\\|~\/)/m);
  });

  it("tells the agent to run pinboard where the board's guide says codelead board, only for a board whose guide says it", () => {
    const sentence = "- Where that AGENTS.md says `codelead board`, run `pinboard`.";
    expect(blockBody({ id: "claude", workspace: "acme", project: "web", holdsBoard: true })).not.toContain(sentence);
    expect(blockBody({ id: "claude", workspace: "acme", project: "web", holdsBoard: true, codeleadGuide: true })).toContain(sentence);
  });
});

describe("which agents the app offers", () => {
  it("offers Claude Code, Codex and OpenClaw everywhere, and CodeLead only where its command is installed or the board has it", () => {
    const names = (offer: Parameters<typeof offeredAgents>[0]): string[] => offeredAgents(offer).map((agent) => agent.name);
    expect(names({ codeleadInstalled: false })).toEqual(["Claude Code", "Codex", "OpenClaw"]);
    expect(names({ codeleadInstalled: false, onBoard: ["claude", "codex"] })).toEqual(["Claude Code", "Codex", "OpenClaw"]);
    expect(names({ codeleadInstalled: true })).toEqual(["Claude Code", "Codex", "CodeLead", "OpenClaw"]);
    expect(names({ codeleadInstalled: false, onBoard: ["claude", "codelead"] })).toEqual(["Claude Code", "Codex", "CodeLead", "OpenClaw"]);
    expect(offers({ id: "claude" }, { codeleadInstalled: false })).toBe(true);
    expect(offers({ id: "codelead" }, { codeleadInstalled: false })).toBe(false);
  });

  it("says nothing of CodeLead in what it shows of the agents it offers without it", () => {
    for (const agent of offeredAgents({ codeleadInstalled: false })) {
      const words = [agent.name, agent.does, agent.first(atBoard).text, agent.first(atBoard).where, agent.first(elsewhere).text, blockText({ id: agent.id, workspace: "acme", project: "web", holdsBoard: true, boardFolder: "docs/pinboard" })];
      for (const word of words) expect(word).not.toMatch(/codelead/i);
    }
  });
});
