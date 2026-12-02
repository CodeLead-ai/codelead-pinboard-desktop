import { describe, expect, it } from "vitest";
import { addressedLine, decisionsLine, shortTitle, TOOLTIP_LIMIT, trayWords } from "../src/trayWords.js";

describe("the tray's words", () => {
  it("says each count in a sentence, with its plural", () => {
    expect([0, 1, 2].map(addressedLine)).toEqual(["No card is addressed to you", "1 card is addressed to you", "2 cards are addressed to you"]);
    expect([0, 1, 3].map(decisionsLine)).toEqual(["No decision waits on you", "1 decision waits on you", "3 decisions wait on you"]);
  });

  it("puts a short title beside the icon, and nothing when nothing waits", () => {
    expect(shortTitle({ addressed: 0, decisions: 0 })).toBe("");
    expect(shortTitle({ addressed: 2, decisions: 0 })).toBe("2 for you");
    expect(shortTitle({ addressed: 0, decisions: 1 })).toBe("1 to decide");
    expect(shortTitle({ addressed: 2, decisions: 1 })).toBe("2 for you · 1 to decide");
  });

  it("gives the menu's lines and the tooltip from the counts and the board's name", () => {
    expect(trayWords({ kind: "counted", name: "my-app-workspace", counts: { addressed: 1, decisions: 2 } })).toEqual({
      title: "1 for you · 2 to decide",
      tooltip: "Pinboard · my-app-workspace: 1 for you · 2 to decide",
      lines: ["1 card is addressed to you", "2 decisions wait on you"]
    });
    expect(trayWords({ kind: "counted", name: "quiet", counts: { addressed: 0, decisions: 0 } }).tooltip).toBe("Pinboard · quiet: nothing waits on you");
  });

  it("says when no board is open, while it is read, and when the server refuses it", () => {
    expect(trayWords({ kind: "none" })).toEqual({ title: "", tooltip: "Pinboard: no board is open", lines: ["No board is open", "Open a board folder to see what waits on you"] });
    expect(trayWords({ kind: "reading", name: "b" }).lines[0]).toBe("Reading the board…");
    const problem = trayWords({ kind: "problem", name: "b", problem: "Refused: board.json cannot be used." });
    expect(problem.title).toBe("!");
    expect(problem.lines).toEqual(["The board cannot be read", "Refused: board.json cannot be used."]);
  });

  it("keeps the tooltip within what a Windows tray icon holds", () => {
    const words = trayWords({ kind: "counted", name: "x".repeat(300), counts: { addressed: 1, decisions: 1 } });
    expect(words.tooltip.length).toBe(TOOLTIP_LIMIT);
    expect(words.tooltip.endsWith("…")).toBe(true);
  });
});
