import fs from "node:fs";
import path from "node:path";
import { BOARD_FOLDERS, boardConfigPath, inspectBoardConfig, isBoardRefusal, NEW_BOARD_FOLDER } from "@codelead/pinboard/core";
import { personOf } from "@codelead/pinboard/server";

/**
 * Whether a folder the person chose is a board the app can open, read with the core's own reading of
 * board.json and the server's own rule for the person the page writes as (a board the server would
 * refuse is refused here first, in words, before anything is started).
 *
 * The folder may be the board folder itself, or the folder that holds one: in `docs/pinboard` (where
 * `pinboard init` and the app put a new board), or in `docs/codelead/board` (where boards were made
 * before; such a board is opened where it is, and nothing in it is moved).
 *
 * A refusal says why, as `kind`:
 * - `no-folder`: there is no folder there (nothing, or a file);
 * - `no-board`: a folder with no board.json in it nor in its `docs/pinboard` or `docs/codelead/board`
 *   (the app then offers to create a board there, in `docs/pinboard`);
 * - `two-boards`: a folder whose `docs/pinboard` and `docs/codelead/board` both hold a board: the app
 *   does not pick one, and says how to choose (the board's own folder);
 * - `unusable`: a board.json the core cannot read;
 * - `no-person`: a board the server refuses (it has no person for the page to write as).
 */
export type BoardRefusalKind = "no-folder" | "no-board" | "two-boards" | "unusable" | "no-person";

export type BoardFolder = { ok: true; dir: string; name: string; person: string } | { ok: false; kind: BoardRefusalKind; reason: string };

/** What a board folder holds, in the words every refusal ends with. */
export const BOARD_FOLDER_WORDS =
  `A board folder holds board.json, with AGENTS.md, events.jsonl and the items folder beside it. ` +
  `\`pinboard init\` makes one, in ${NEW_BOARD_FOLDER} of a repository. Choose that folder, or the repository that holds it.`;

/** The words for a folder that holds two boards: which ones, and how to choose. */
export function twoBoardsReason(chosen: string, dirs: readonly string[]): string {
  const names = dirs.map((dir) => path.relative(chosen, dir).split(path.sep).join("/"));
  return (
    `${chosen} holds two boards, in ${names.join(" and ")}. The app opens one board per workspace and does not pick one by itself. ` +
    `Choose the folder of the board you want (${names.join(" or ")} inside it) with Add an existing folder. ` +
    `To stop this question, keep one board: move the folder of the other out of the project.`
  );
}

export function checkBoardFolder(folder: string): BoardFolder {
  const chosen = path.resolve(folder);
  let isFolder = false;
  try {
    isFolder = fs.statSync(chosen).isDirectory();
  } catch {
    isFolder = false;
  }
  if (!isFolder) return { ok: false, kind: "no-folder", reason: `There is no folder at ${chosen}. ${BOARD_FOLDER_WORDS}` };
  let dir: string | undefined;
  if (fs.existsSync(boardConfigPath(chosen))) dir = chosen;
  else {
    const holding = BOARD_FOLDERS.map((inside) => path.join(chosen, ...inside.split("/"))).filter((inside) => fs.existsSync(boardConfigPath(inside)));
    if (holding.length > 1) return { ok: false, kind: "two-boards", reason: twoBoardsReason(chosen, holding) };
    dir = holding[0];
  }
  if (dir === undefined) {
    return { ok: false, kind: "no-board", reason: `${chosen} is not a board folder: there is no board.json in it, nor in its ${BOARD_FOLDERS.join(" or ")}. ${BOARD_FOLDER_WORDS}` };
  }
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
