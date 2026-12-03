import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * The `pinboard` command without npm: a small launcher the app writes where a terminal finds
 * commands, which runs the package's command line bundled in the app (build/cli.js, launcherCli.ts)
 * with the app's own runtime, as Node (`ELECTRON_RUN_AS_NODE=1`): packed, the app's executable; from
 * the sources, this repository's Electron. It also tells that command where the app keeps its list of
 * workspaces, so that `pinboard` finds the board from any project of a workspace (boardLookup.ts).
 *
 * - macOS and Linux: a shell script named `pinboard`, in a folder the terminal already searches when
 *   there is a good one, else in `~/.local/bin` with a line added to the shell's settings file
 *   (commandPlace.ts chooses; `launcherPlace` is that fallback).
 * - Windows: `%LOCALAPPDATA%\Pinboard\bin\pinboard.cmd`.
 *
 * The app knows its own launcher by the marker line, and never writes over a `pinboard` without it.
 */
export const LAUNCHER_MARKER = "pinboard-desktop-launcher";

export interface LauncherPlace {
  dir: string;
  file: string;
}

/** What the launcher runs: the runtime, the bundled command line, and the app's list of workspaces. */
export interface LauncherTarget {
  runtime: string;
  cli: string;
  workspaces: string;
}

export function launcherPlace(platform: NodeJS.Platform, home: string, localAppData?: string): LauncherPlace {
  if (platform === "win32") {
    const dir = path.join(localAppData ?? path.join(home, "AppData", "Local"), "Pinboard", "bin");
    return { dir, file: path.join(dir, "pinboard.cmd") };
  }
  const dir = path.join(home, ".local", "bin");
  return { dir, file: path.join(dir, "pinboard") };
}

/** A word for sh, in single quotes. */
const sh = (word: string): string => `'${word.replace(/'/g, "'\\''")}'`;
/** A word for cmd, in double quotes (a Windows path holds no quote; % is doubled). */
const cmd = (word: string): string => `"${word.replace(/%/g, "%%")}"`;

export function launcherText(target: LauncherTarget, platform: NodeJS.Platform): string {
  if (platform === "win32") {
    return [
      "@echo off",
      `rem ${LAUNCHER_MARKER}`,
      "rem Written by Pinboard Desktop: the board's command, run by the app's own runtime. The app may write this file again.",
      "setlocal",
      'set "ELECTRON_RUN_AS_NODE=1"',
      `set "PINBOARD_DESKTOP_WORKSPACES=${target.workspaces.replace(/%/g, "%%")}"`,
      `${cmd(target.runtime)} ${cmd(target.cli)} %*`,
      ""
    ].join("\r\n");
  }
  return [
    "#!/bin/sh",
    `# ${LAUNCHER_MARKER}`,
    "# Written by Pinboard Desktop: the board's command, run by the app's own runtime. The app may write this file again.",
    `PINBOARD_DESKTOP_WORKSPACES=${sh(target.workspaces)} ELECTRON_RUN_AS_NODE=1 exec ${sh(target.runtime)} ${sh(target.cli)} "$@"`,
    ""
  ].join("\n");
}

/** Whether a file's text is a launcher this app wrote: its marker line, among the first lines. */
export function isOurs(text: string): boolean {
  return text
    .split(/\r?\n/)
    .slice(0, 4)
    .some((line) => line.trim() === `# ${LAUNCHER_MARKER}` || line.trim().toLowerCase() === `rem ${LAUNCHER_MARKER}`);
}

/** A sh word in single quotes, as `sh` writes it (`'\''` for a quote inside). */
const SH_WORD = "'((?:[^']|'\\\\'')*)'";
const unSh = (word: string): string => word.replace(/'\\''/g, "'");

/**
 * What a launcher of the app runs, read back from its text (the inverse of `launcherText`), or
 * undefined when the text is not one the app writes in this form.
 */
export function launcherTargetOf(text: string, platform: NodeJS.Platform): LauncherTarget | undefined {
  if (!isOurs(text)) return undefined;
  if (platform === "win32") {
    const lines = text.split(/\r?\n/);
    const store = lines.map((line) => /^set "PINBOARD_DESKTOP_WORKSPACES=(.*)"$/.exec(line.trim())).find(Boolean)?.[1];
    const run = lines.map((line) => /^"([^"]*)" "([^"]*)" %\*$/.exec(line.trim())).find(Boolean);
    if (store === undefined || !run) return undefined;
    const unCmd = (word: string): string => word.replace(/%%/g, "%");
    return { runtime: unCmd(run[1]!), cli: unCmd(run[2]!), workspaces: unCmd(store) };
  }
  const pattern = new RegExp(`^PINBOARD_DESKTOP_WORKSPACES=${SH_WORD} ELECTRON_RUN_AS_NODE=1 exec ${SH_WORD} ${SH_WORD} "\\$@"$`);
  for (const line of text.split(/\r?\n/)) {
    const found = pattern.exec(line.trim());
    if (found) return { runtime: unSh(found[2]!), cli: unSh(found[3]!), workspaces: unSh(found[1]!) };
  }
  return undefined;
}

/** Whether a launcher's target is a packed app (its command in the app's resources, pinboard-cli/cli.js) rather than a checkout of the sources (build/cli.js). */
export function isPackedTarget(target: LauncherTarget): boolean {
  return /[\\/]pinboard-cli[\\/]cli\.js$/i.test(target.cli);
}

/** What is at the launcher's place: nothing, the app's own (as it would write it now, or for another copy of the app), or another program's. */
export type LauncherState = { kind: "missing" } | { kind: "ours"; current: boolean } | { kind: "foreign" };

export function launcherState(place: LauncherPlace, wanted: string): LauncherState {
  let text: string;
  try {
    text = fs.readFileSync(place.file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { kind: "missing" };
    return { kind: "foreign" };
  }
  return isOurs(text) ? { kind: "ours", current: text === wanted } : { kind: "foreign" };
}

export class LauncherRefusal extends Error {}

/** Writes the launcher; refuses, in words, when a `pinboard` that is not the app's is there. */
export function installLauncher(place: LauncherPlace, text: string, platform: NodeJS.Platform): "installed" | "updated" | "same" {
  const state = launcherState(place, text);
  if (state.kind === "foreign") throw new LauncherRefusal(`There is a ${path.basename(place.file)} in ${place.dir} that is not Pinboard's; it was left as it is.`);
  if (state.kind === "ours" && state.current) return "same";
  fs.mkdirSync(place.dir, { recursive: true });
  const temporary = path.join(place.dir, `.${path.basename(place.file)}.${process.pid}.tmp`);
  fs.writeFileSync(temporary, text, { encoding: "utf8", mode: 0o755 });
  if (platform !== "win32") fs.chmodSync(temporary, 0o755);
  fs.renameSync(temporary, place.file);
  return state.kind === "missing" ? "installed" : "updated";
}

/** Whether two paths name the same place (without following links; macOS and Windows ignore case). */
export function samePath(left: string, right: string, platform: NodeJS.Platform): boolean {
  const a = path.resolve(left).replace(/[\\/]+$/, "");
  const b = path.resolve(right).replace(/[\\/]+$/, "");
  return platform === "win32" || platform === "darwin" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** The folders of a PATH, in order (its own `~` and `$HOME` read as the home folder). */
export function pathEntries(pathValue: string | undefined, platform: NodeJS.Platform, home: string): string[] {
  if (!pathValue) return [];
  const separator = platform === "win32" ? ";" : ":";
  return pathValue
    .split(separator)
    .filter((entry) => entry.trim() !== "")
    .map((entry) => entry.replace(/^~(?=$|[\\/])/, home).replace(/^\$HOME(?=$|[\\/])/, home).replace(/^%USERPROFILE%/i, home));
}

/** Whether a folder is on a PATH (the PATH's own `~` and `$HOME` read as the home folder). */
export function onPath(dir: string, pathValue: string | undefined, platform: NodeJS.Platform, home: string): boolean {
  return pathEntries(pathValue, platform, home).some((entry) => samePath(entry, dir, platform));
}

/** The one line that puts the launcher's folder on the PATH, and where it goes, for the person's shell. */
export interface PathAdvice {
  /** What to do with the line, in words. */
  how: string;
  line: string;
}

export function pathAdvice(dir: string, platform: NodeJS.Platform, home: string, shell: string | undefined): PathAdvice {
  if (platform === "win32") {
    return {
      how: "Run this line once in PowerShell, then open a new terminal:",
      line: `[Environment]::SetEnvironmentVariable("Path", [Environment]::GetEnvironmentVariable("Path", "User") + ";${dir}", "User")`
    };
  }
  const shown = dir.startsWith(`${home}${path.sep}`) ? `$HOME/${dir.slice(home.length + 1)}` : dir;
  const name = path.basename(shell ?? "");
  if (name === "fish") return { how: "Run this line once in a terminal, then open a new one:", line: `fish_add_path ${shown.replace(/^\$HOME/, "~")}` };
  const file = name === "zsh" ? "~/.zprofile" : name === "bash" ? (platform === "darwin" ? "~/.bash_profile" : "~/.bashrc") : "~/.profile";
  return { how: `Add this line at the end of ${file}, then open a new terminal:`, line: `export PATH="${shown}:$PATH"` };
}

/**
 * The PATH a terminal of the person's own shell gets (an app opened from the Finder gets a short
 * one of its own): the login shell asked once, with a time limit. Undefined when it cannot be read.
 */
export function loginShellPath(shell: string | undefined, timeoutMs = 3000): Promise<string | undefined> {
  if (!shell || process.platform === "win32") return Promise.resolve(undefined);
  const mark = "__PINBOARD_PATH__";
  return new Promise((resolve) => {
    let output = "";
    let done = false;
    const finish = (value: string | undefined): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(shell, ["-ilc", `printf '%s%s%s' '${mark}' "$PATH" '${mark}'`], { stdio: ["ignore", "pipe", "ignore"], detached: false });
    } catch {
      finish(undefined);
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
      finish(undefined);
    }, timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      output += chunk;
    });
    child.on("error", () => finish(undefined));
    child.on("close", () => {
      const start = output.indexOf(mark);
      const end = output.indexOf(mark, start + mark.length);
      finish(start >= 0 && end > start ? output.slice(start + mark.length, end) : undefined);
    });
  });
}
