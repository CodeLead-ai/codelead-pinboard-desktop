import path from "node:path";

/**
 * The board folder the app was started with, if any: `npm start -- <folder>` (`electron . <folder>`),
 * or `Pinboard <folder>` once packed. Switches (`--inspect=0`, Chromium's own, macOS's `-psn_…`) are
 * not folders; started from its sources (`electron .`), the first word after them is the app's own
 * folder. A relative folder is read from the folder the app was started in.
 */
export function folderFromArgv(argv: readonly string[], withAppPath: boolean, cwd: string): string | undefined {
  const words = argv.slice(1).filter((word) => !word.startsWith("-"));
  const folder = withAppPath ? words[1] : words[0];
  return folder === undefined || folder.trim() === "" ? undefined : path.resolve(cwd, folder);
}
