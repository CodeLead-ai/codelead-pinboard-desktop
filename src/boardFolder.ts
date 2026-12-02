import fs from "node:fs";
import path from "node:path";
import { BOARD_FOLDER, boardConfigPath, inspectBoardConfig, isBoardRefusal } from "@codelead/pinboard/core";
import { personOf } from "@codelead/pinboard/server";

/**
 * Whether a folder the person chose is a board the app can open, read with the core's own reading of
 * board.json and the server's own rule for the person the page writes as (a board the server would
 * refuse is refused here first, in words, before anything is started).
 *
 * The folder may be the board folder itself, or the folder that holds one in `docs/codelead/board`
 * (a repository's root, where `pinboard init` puts it).
 *
 * A refusal says why, as `kind`:
 * - `no-folder`: there is no folder there (nothing, or a file);
 * - `no-board`: a folder with no board.json in it nor in its `docs/codelead/board` (the app then
 *   offers to create a board there, newBoard.ts);
 * - `unusable`: a board.json the core cannot read;
 * - `no-person`: a board the server refuses (it has no person for the page to write as).
 */
export type BoardRefusalKind = "no-folder" | "no-board" | "unusable" | "no-person";

export type BoardFolder = { ok: true; dir: string; name: string; person: string } | { ok: false; kind: BoardRefusalKind; reason: string };

/** What a board folder holds, in the words every refusal ends with. */
export const BOARD_FOLDER_WORDS =
  `A board folder holds board.json, with AGENTS.md, events.jsonl and the items folder beside it. ` +
  `\`pinboard init\` makes one, in ${BOARD_FOLDER} of a repository. Choose that folder, or the repository that holds it.`;

export function checkBoardFolder(folder: string): BoardFolder {
  const chosen = path.resolve(folder);
  let isFolder = false;
  try {
    isFolder = fs.statSync(chosen).isDirectory();
  } catch {
    isFolder = false;
  }
  if (!isFolder) return { ok: false, kind: "no-folder", reason: `There is no folder at ${chosen}. ${BOARD_FOLDER_WORDS}` };
  const inside = path.join(chosen, ...BOARD_FOLDER.split("/"));
  const dir = fs.existsSync(boardConfigPath(chosen)) ? chosen : fs.existsSync(boardConfigPath(inside)) ? inside : undefined;
  if (dir === undefined) return { ok: false, kind: "no-board", reason: `${chosen} is not a board folder: there is no board.json in it, nor in its ${BOARD_FOLDER}. ${BOARD_FOLDER_WORDS}` };
  const inspected = inspectBoardConfig(dir);
  if (!("config" in inspected)) return { ok: false, kind: "unusable", reason: `The board.json in ${dir} cannot be used: ${inspected.problems.join("; ")}.` };
  try {
    const person = personOf(inspected.config);
    return { ok: true, dir, name: inspected.config.name, person: person.id };
  } catch (error) {
    if (isBoardRefusal(error)) return { ok: false, kind: "no-person", reason: error.message };
    throw error;
  }
}
