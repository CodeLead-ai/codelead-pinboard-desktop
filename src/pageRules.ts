import type { BoardPayload, CardSummary } from "@codelead/pinboard/server";

/**
 * The page's own rule for a decision that waits on the person, copied from the Pinboard package's
 * page (`src/page/src/model.tsx`: `lastColumnOf` and `waitsForDecision`, at the commit package.json
 * pins). No entry of the package exports it (`.`, `./core`, `./server`, `./import`, `./cli`), so the
 * app keeps this copy; test/pageRules.test.ts pins the same behaviour. When the package exports it,
 * this file goes and counts.ts imports it from there.
 */

/** The board's last column (Done), where a card's work is over. */
export function lastColumnOf(board: Pick<BoardPayload, "columns">): string | undefined {
  return board.columns[board.columns.length - 1]?.id;
}

/** A decision that still waits on the person: not decided, not in the last column, not archived. */
export function waitsForDecision(card: Pick<CardSummary, "type" | "decided" | "archived" | "column">, board: Pick<BoardPayload, "columns">): boolean {
  return card.type === "decision" && !card.decided && card.archived === undefined && card.column !== lastColumnOf(board);
}
