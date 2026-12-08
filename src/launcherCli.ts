import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BOARD_FOLDERS, boardConfigPath, boardLocation, twoBoardsWords } from "@codelead/pinboard/core";
import { consoleLog, createBoardCommand, runBoardServe, type BoardServeOptions } from "@codelead/pinboard/cli";
import { withBoard, workspaceForFolder } from "./boardLookup.js";
import { readJsonFile } from "./jsonFile.js";
import { parseWorkspaces } from "./workspaces.js";

/**
 * The `pinboard` command the app installs (launcher.ts), bundled as build/cli.js: the package's own
 * command tree (`createBoardCommand`, what the package's bin runs), with three things of the app:
 *
 * - **The board from any project of a workspace.** Run in a folder that belongs to a workspace on this
 *   computer (the app's list, whose file the launcher names in PINBOARD_DESKTOP_WORKSPACES), a command
 *   on a board gets `--board <that workspace's board folder>`, unless it names one (boardLookup.ts).
 * - **`pinboard where`**: prints the board folder for the folder it runs in (what an agent reads
 *   AGENTS.md from), or says there is none.
 * - **`pinboard serve`** serves the page the app carries (build/page; packed, Resources/page), since
 *   the bundle has no package folder to build one in.
 */
declare const PINBOARD_PACKAGE_VERSION: string;

const here = path.dirname(fileURLToPath(import.meta.url));
const store = process.env.PINBOARD_DESKTOP_WORKSPACES;
const workspaces = store ? parseWorkspaces(readJsonFile(store)) : [];
const found = workspaceForFolder(process.cwd(), workspaces);
const args = found ? withBoard(process.argv.slice(2), found.workspace.dir) : process.argv.slice(2);

const program = createBoardCommand({ name: "pinboard", log: consoleLog }).version(PINBOARD_PACKAGE_VERSION);

program
  .command("where")
  .description(`Print the board folder of the folder you are in: its workspace's board (Pinboard Desktop's list), or the board in ${BOARD_FOLDERS.join(" or ")} of its repository`)
  .option("--board <dir>", "the board folder (printed as it is, when it holds a board)")
  .action((options: { board?: string }) => {
    let dir: string;
    if (options.board) dir = path.resolve(options.board);
    else if (found) dir = found.workspace.dir;
    else {
      const location = boardLocation(process.cwd());
      // Two boards and no workspace to say which: as every command that reads, the first, and the words that say so and how to choose.
      if (location.others.length > 0) consoleLog.warn(twoBoardsWords(location, { command: "pinboard", read: true, from: process.cwd() }));
      dir = location.dir;
    }
    if (fs.existsSync(boardConfigPath(dir))) {
      process.stdout.write(`${dir}\n`);
      return;
    }
    consoleLog.warn(
      options.board
        ? `There is no board in ${dir} (no board.json there).`
        : `This folder belongs to no workspace of Pinboard Desktop on this computer, and its repository has no board (in ${BOARD_FOLDERS.join(" or ")}). Add the project to a workspace in the app, or run \`pinboard init\` in the repository.`
    );
    process.exitCode = 1;
  });

const pageDir = [path.join(here, "page"), path.join(here, "..", "page")].find((dir) => fs.existsSync(path.join(dir, "index.html")));
const serve = program.commands.find((command) => command.name() === "serve");
if (serve && pageDir) {
  serve.action(async (options: BoardServeOptions) => {
    process.exitCode = await runBoardServe(options, { command: "pinboard", log: consoleLog, pageDir });
  });
}

program.parseAsync([process.argv[0] ?? "node", process.argv[1] ?? "pinboard", ...args]).catch((error: unknown) => {
  consoleLog.warn(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
