import { describe, expect, it } from "vitest";
import type { BoardPayload, CardSummary } from "@codelead/pinboard/server";
import { lastColumnOf, waitsForDecision } from "../src/pageRules.js";

/**
 * The app's copy of the page's rule (the package's src/page/src/model.tsx): the same answers as the
 * page gives, case by case.
 */
const board = { columns: [{ id: "inbox" }, { id: "pinned" }, { id: "doing" }, { id: "done" }] } as unknown as BoardPayload;

function card(more: Partial<CardSummary>): CardSummary {
  return { id: 1, type: "decision", title: "#1", column: "inbox", ...more } as CardSummary;
}

describe("the page's rule for a decision that waits on the person", () => {
  it("takes the board's last column as the one where work is over", () => {
    expect(lastColumnOf(board)).toBe("done");
    expect(lastColumnOf({ columns: [] } as unknown as BoardPayload)).toBeUndefined();
  });

  it("counts a decision that is not decided, not in the last column and not archived, in any other column", () => {
    for (const column of ["inbox", "pinned", "doing"]) expect(waitsForDecision(card({ column }), board), column).toBe(true);
    // A column the board does not list is not its last one: the card still waits.
    expect(waitsForDecision(card({ column: "elsewhere" }), board)).toBe(true);
  });

  it("does not count a decided decision, one in the last column, or an archived one", () => {
    expect(waitsForDecision(card({ decided: true }), board)).toBe(false);
    expect(waitsForDecision(card({ column: "done" }), board)).toBe(false);
    expect(waitsForDecision(card({ archived: "2026-11-20T10:00:00Z" }), board)).toBe(false);
  });

  it("counts a decision whose decided flag is false or absent alike", () => {
    expect(waitsForDecision(card({ decided: false }), board)).toBe(true);
    expect(waitsForDecision(card({}), board)).toBe(true);
  });

  it("counts only decisions: no other type waits for a decision", () => {
    for (const type of ["task", "question", "idea", "review", "note", "Decision"]) expect(waitsForDecision(card({ type }), board), type).toBe(false);
  });

  it("on a board with no columns, every open decision waits (there is no last column)", () => {
    expect(waitsForDecision(card({ column: "done" }), { columns: [] } as unknown as BoardPayload)).toBe(true);
  });
});
