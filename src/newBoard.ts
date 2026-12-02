import path from "node:path";
import { BOARD_FOLDER, boardContext, defaultParticipants, initBoard, type Participant } from "@codelead/pinboard/core";

/**
 * A new board in a folder that has none, made by the package's own `initBoard` (the code of
 * `pinboard init`), offered to the person first in a dialog that says what will be written and where.
 *
 * The board goes in `docs/codelead/board` inside the folder the person chose (not in a repository
 * above it), named after that folder (`my-app` → `my-app-workspace`), with this computer's user as
 * its person and the package's default agent (`defaultParticipants`: Claude Code, `claude`). The
 * core writes board.json, AGENTS.md, an empty events.jsonl, a .gitignore and the folders items and
 * cursors, never over a file already there, and refuses when a board.json is there already.
 */
export interface BoardOffer {
  /** The folder the person chose, absolute. */
  folder: string;
  /** Where the board would go: `<folder>/docs/codelead/board`. */
  dir: string;
  name: string;
  participants: Participant[];
  /** The dialog's words. */
  message: string;
  detail: string;
  /** The dialog's buttons: create first (the default), cancel second. */
  buttons: [string, string];
}

export const CREATE_BUTTON = "Create the Board";
export const CANCEL_BUTTON = "Cancel";

/** What the app offers for a folder with no board. `userName` is for the tests; the app uses this computer's user. */
export function boardOffer(folder: string, userName?: string): BoardOffer {
  const chosen = path.resolve(folder);
  const dir = path.join(chosen, ...BOARD_FOLDER.split("/"));
  const name = `${path.basename(chosen) || "my"}-workspace`;
  const participants = defaultParticipants(userName);
  const person = participants.find((entry) => entry.kind === "person");
  const agent = participants.find((entry) => entry.kind === "agent");
  const detail = [
    `There is no board in ${chosen} yet. Pinboard can create one there.`,
    "",
    `It writes one new folder, ${BOARD_FOLDER}, inside the folder you chose. In it: board.json, AGENTS.md, events.jsonl, .gitignore, and the empty folders items and cursors. Nothing else is changed, and a file that is already there is kept as it is.`,
    "",
    `The board will be called ${name}.${person ? ` You are its person (${person.id}).` : ""}${agent ? ` ${agent.name} (${agent.id}) is its agent.` : ""} You can change these later in board.json.`
  ].join("\n");
  return { folder: chosen, dir, name, participants, message: "Create a board in this folder?", detail, buttons: [CREATE_BUTTON, CANCEL_BUTTON] };
}

/** Creates the board the offer describes; returns what it wrote, relative to the board folder. Throws the core's refusal (a board is there already, say). */
export function createBoard(offer: BoardOffer): string[] {
  return initBoard(boardContext({ dir: offer.dir, root: offer.folder }), { name: offer.name, participants: offer.participants });
}
