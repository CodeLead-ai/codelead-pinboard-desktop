import { waitsForDecision } from "@codelead/pinboard/core";
import type { BoardPayload, NotificationsPayload } from "@codelead/pinboard/server";

/**
 * The two numbers of the menu bar (macOS) or the tray (Windows), from the two answers the page itself
 * reads (`GET /api/board` and `GET /api/notifications`, the server's `boardPayload` and
 * `notificationsPayload`), each counted by the rule the page shows it by:
 *
 * - **addressed**: the cards whose tile shows "@you", those of the notifications' `addressedByCard`
 *   (the core's check for the person: what is unseen and mentions them) that are on the board and
 *   not archived;
 * - **decisions**: the decision cards that wait on the person, by the package's own `waitsForDecision`
 *   (@codelead/pinboard/core, the rule the page marks a tile by: not decided, not in the board's last
 *   column, not archived).
 *
 * Both count the whole board, as the page shows it with "All projects" picked.
 */
export interface TrayCounts {
  addressed: number;
  decisions: number;
}

export function trayCounts(board: BoardPayload, notes: NotificationsPayload): TrayCounts {
  const shown = board.cards.filter((card) => card.archived === undefined);
  return {
    addressed: shown.filter((card) => (notes.addressedByCard[String(card.id)] ?? 0) > 0).length,
    decisions: board.cards.filter((card) => waitsForDecision(card, board)).length
  };
}
