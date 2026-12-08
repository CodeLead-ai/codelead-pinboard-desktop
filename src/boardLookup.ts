import fs from "node:fs";
import path from "node:path";
import { sameFolder } from "./recentBoards.js";
import type { Workspace, WorkspaceProject } from "./workspaces.js";

/**
 * How the `pinboard` command the app installs finds the board from any project of a workspace, with
 * no path of this computer written in the project: the app's own list of workspaces (its user-data
 * folder, workspaces.json) says which workspace a folder belongs to. A folder belongs to a workspace
 * when it is one of its projects' folders or inside one (the deepest such project wins).
 *
 * The command then runs as `pinboard <command> … --board <that workspace's board folder>`. A
 * `--board` the caller gave always wins; a folder of no workspace runs the package's command as it
 * is (which looks for `docs/pinboard`, then `docs/codelead/board`, in the repository it is in).
 */

/** A folder with its links resolved (macOS's /var is /private/var), or as given when it does not exist. */
export function realOf(folder: string): string {
  try {
    return fs.realpathSync(folder);
  } catch {
    return path.resolve(folder);
  }
}

function inside(folder: string, parent: string, platform: NodeJS.Platform): boolean {
  if (sameFolder(folder, parent, platform)) return true;
  const caseless = platform === "win32" || platform === "darwin";
  const child = caseless ? folder.toLowerCase() : folder;
  const base = caseless ? parent.toLowerCase() : parent;
  return child.startsWith(base.endsWith(path.sep) ? base : `${base}${path.sep}`);
}

/** The workspace and project a folder belongs to, or undefined. */
export function workspaceForFolder(cwd: string, workspaces: readonly Workspace[], platform: NodeJS.Platform = process.platform): { workspace: Workspace; project: WorkspaceProject } | undefined {
  const here = realOf(cwd);
  let best: { workspace: Workspace; project: WorkspaceProject; depth: number } | undefined;
  for (const workspace of workspaces) {
    for (const project of workspace.projects) {
      const folder = realOf(project.folder);
      if (!inside(here, folder, platform)) continue;
      const depth = folder.length;
      if (!best || depth > best.depth) best = { workspace, project, depth };
    }
  }
  return best ? { workspace: best.workspace, project: best.project } : undefined;
}

/** Whether the arguments name a board already (`--board <dir>` or `--board=<dir>`), before any `--`. */
export function namesBoard(args: readonly string[]): boolean {
  for (const word of args) {
    if (word === "--") return false;
    if (word === "--board" || word.startsWith("--board=")) return true;
  }
  return false;
}

/** The commands that read or write a board, and so take `--board` (not `init`, which makes one, nor `help`, nor the launcher's own `where`). */
const NOT_ON_A_BOARD = new Set(["init", "help", "where"]);

/**
 * The arguments with `--board <dir>` added: only when they start with a command that works on a
 * board and do not name one already. It goes before a `--`, if there is one.
 */
export function withBoard(args: readonly string[], board: string): string[] {
  const command = args[0];
  if (command === undefined || command.startsWith("-") || NOT_ON_A_BOARD.has(command) || namesBoard(args)) return [...args];
  // `schedules` alone is its list; the option belongs to the list, so the list is named.
  const words = command === "schedules" && (args[1] === undefined || args[1].startsWith("-")) ? ["schedules", "list", ...args.slice(1)] : [...args];
  const end = words.indexOf("--");
  return end < 0 ? [...words, "--board", board] : [...words.slice(0, end), "--board", board, ...words.slice(end)];
}
