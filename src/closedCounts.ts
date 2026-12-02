import { boardContext, checkBoard, readBoardConfig, workspaceOf } from "@codelead/pinboard/core";
import { boardPayload, editorInfo, notificationsPayload, personOf } from "@codelead/pinboard/server";
import { checkBoardFolder } from "./boardFolder.js";
import { trayCounts } from "./counts.js";
import type { WatchResult } from "./boardWatch.js";

/**
 * The two counts of a workspace whose board is not open, with no server started for it: the same
 * two answers the board's server gives the page (`GET /api/board` is `boardPayload`,
 * `GET /api/notifications` is `notificationsPayload` of the person's `checkBoard`), made by the
 * package's own functions in this process, then counted as the open board's are (counts.ts).
 *
 * It reads; it writes nothing a board keeps: the check runs without `synthesize` (a change made
 * without an event is the board's own server's to announce, as the page's process leaves it to its
 * watcher) and without `ack`. When the board changed since its last full reading, the core's check
 * holds the board's lock for the moment it reads (the lock file, which git ignores, comes and goes).
 */
export function countsOfClosedBoard(dir: string): WatchResult {
  const checked = checkBoardFolder(dir);
  if (!checked.ok) return { problem: checked.reason };
  try {
    const ctx = boardContext({ dir: checked.dir });
    const { config } = readBoardConfig(ctx.dir);
    const person = personOf(config);
    const board = boardPayload(ctx, editorInfo(ctx.root, workspaceOf(ctx.root, config)));
    const notes = notificationsPayload(checkBoard(ctx, { as: person.id, synthesize: false }), config);
    return { counts: trayCounts(board, notes) };
  } catch (error) {
    return { problem: error instanceof Error ? error.message : String(error) };
  }
}
