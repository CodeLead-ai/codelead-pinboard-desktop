import fs from "node:fs";
import path from "node:path";
import { readJsonFile, writeJsonFile } from "./jsonFile.js";
import { installLauncher, isOurs, launcherPlace, launcherTargetOf, onPath, pathAdvice, pathEntries, samePath, type LauncherPlace, type LauncherTarget, type PathAdvice } from "./launcher.js";
import { blockChangeOf, blockIn, BlockRefusal, readText, realFile, removeBlock, SHELL_MARKERS, writeBlock, type BlockChange } from "./markedBlock.js";
import type { CommandPlanShown, LauncherInfo } from "./shellContract.js";

/**
 * Where the `pinboard` command goes (launcher.ts writes it), so that the person has nothing to do by
 * hand:
 *
 * 1. **A folder the terminal already searches.** The first folder of `candidates`, in this order of
 *    preference: `~/.local/bin`, `~/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, that is on the PATH
 *    a new terminal gets (the login shell's), exists (`~/.local/bin` may be made, when the PATH names
 *    it already), may be written by the person without elevated rights, is not a system folder
 *    (`/usr/bin`, `/bin`, `/sbin`, `/usr/sbin`, …: `isSystemFolder`), is not inside another program's
 *    install (a version manager, a virtual environment, a language toolchain, an application:
 *    `otherProgram`, by the folder's path and its real path), and holds no `pinboard` that is not the
 *    app's. No settings file is touched: a terminal that is already open finds the command at once.
 * 2. **Otherwise, the line.** The command goes in `~/.local/bin`, and the app adds the line that puts
 *    that folder on the PATH to the shell's settings file (`profileTarget`), as a block between
 *    `# pinboard:start` and `# pinboard:end` (markedBlock.ts), which it can remove again.
 * 3. **An unknown shell** (or a settings file the app may not write, or one whose markers do not
 *    pair): the line to copy, as before.
 *
 * A launcher of the app that is already in a folder that still does (or `~/.local/bin` with the
 * app's line) stays where it is. The app keeps one launcher: installing it in one place removes the
 * app's own (never another program's) from the others.
 *
 * Nothing here runs a shell: the PATH comes in `CommandSetting`, read by the app from the login shell
 * (launcher.ts, `loginShellPath`), or given by a test.
 */

export interface CommandSetting {
  platform: NodeJS.Platform;
  home: string;
  /** The PATH a terminal opened now gets (the login shell's). */
  pathValue: string | undefined;
  /** False when the login shell could not be read and `pathValue` is the app's own PATH: "found" then reads "unknown". */
  pathKnown?: boolean;
  /** The person's login shell, as a path (`/bin/zsh`). */
  shell: string | undefined;
  /** The folders a user command may go in, in order of preference (`defaultCandidates`). */
  candidates: readonly string[];
  /** Where the command goes when no candidate will do: `~/.local/bin/pinboard` (Windows: `%LOCALAPPDATA%\Pinboard\bin\pinboard.cmd`). */
  fallback: LauncherPlace;
}

/** The folders a user command may go in, in order of preference. Windows has none: its command has a folder of its own. */
export function defaultCandidates(platform: NodeJS.Platform, home: string): string[] {
  if (platform === "win32") return [];
  return [path.join(home, ".local", "bin"), path.join(home, "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
}

export function commandSetting(input: { platform: NodeJS.Platform; home: string; pathValue: string | undefined; pathKnown?: boolean; shell: string | undefined; localAppData?: string; candidates?: readonly string[] }): CommandSetting {
  return {
    platform: input.platform,
    home: input.home,
    pathValue: input.pathValue,
    ...(input.pathKnown === false ? { pathKnown: false } : {}),
    shell: input.shell,
    candidates: input.candidates ?? defaultCandidates(input.platform, input.home),
    fallback: launcherPlace(input.platform, input.home, input.localAppData)
  };
}

// ---------------------------------------------------------------------------------------------
// Paths

const slashed = (file: string): string => path.resolve(file).replace(/\\/g, "/").replace(/\/+$/, "");

function realOf(file: string): string {
  try {
    return fs.realpathSync(file);
  } catch {
    return path.resolve(file);
  }
}

/** A path as the app's pages show it: `~/…` under the home folder. */
export function tilde(file: string, home: string, platform: NodeJS.Platform): string {
  for (const base of [...new Set([path.resolve(home), realOf(home)])]) {
    if (samePath(file, base, platform)) return "~";
    const inside = platform === "darwin" || platform === "win32" ? path.resolve(file).toLowerCase().startsWith(`${base.toLowerCase()}${path.sep}`) : path.resolve(file).startsWith(`${base}${path.sep}`);
    if (inside) return `~${platform === "win32" ? "\\" : "/"}${path.resolve(file).slice(base.length + 1)}`;
  }
  return path.resolve(file);
}

const SYSTEM_FOLDERS = ["/bin", "/sbin", "/usr/bin", "/usr/sbin", "/usr/libexec", "/usr/lib", "/usr/games", "/etc", "/System", "/Library/Apple", "/var/run/com.apple.security.cryptexd", "/private/var/run/com.apple.security.cryptexd"];

/** Whether a folder is the system's own (or inside one): the app never writes there. */
export function isSystemFolder(dir: string, platform: NodeJS.Platform): boolean {
  if (platform === "win32") return /^[a-z]:\\windows(\\|$)/i.test(path.resolve(dir));
  const caseless = platform === "darwin";
  const at = caseless ? slashed(dir).toLowerCase() : slashed(dir);
  return SYSTEM_FOLDERS.some((system) => {
    const folder = caseless ? system.toLowerCase() : system;
    return at === folder || at.startsWith(`${folder}/`);
  });
}

/**
 * The folders of other programs' installs, by their path: a command the app put there would live in
 * a folder another program owns, and could go when that program is updated or removed.
 */
const OTHER_PROGRAMS: Array<[RegExp, string]> = [
  [/\/node_modules\//i, "a Node package's folder"],
  [/\/(\.nvm|\.fnm|fnm|\.volta|\.nodenv|\.bun|\.deno|\.npm|\.npm-global|\.npm-packages|\.yarn|\.pnpm|pnpm)\//i, "a JavaScript tool's folder"],
  [/\/(\.pyenv|\.rye|\.poetry|pipx|\.?venv|\.?virtualenvs|envs|miniconda3?|anaconda3?|miniforge3|mambaforge|\.conda|\.pixi)\//i, "a Python environment's folder"],
  [/\/(\.rbenv|\.rvm|\.gem|\.cargo|\.rustup|\.ghcup|\.cabal|\.opam|\.juliaup|\.sdkman|\.jenv|\.goenv|\.dotnet|go|toolchains)\//i, "a language toolchain's folder"],
  [/\/(\.asdf|\.mise|mise|\.proto|\.nix-profile|versions)\//i, "a version manager's folder"],
  [/\/(cellar|caskroom|libexec)\//i, "a package manager's own folder"],
  [/\/(homebrew|local)\/opt\//i, "a package manager's own folder"],
  [/\/[^/]+\.(app|framework)\//i, "inside an application"]
];

/** Why a folder is inside another program's install (by its path, its place under the home folder, a virtual environment's marker), or undefined. */
export function otherProgram(dir: string, home: string, platform: NodeJS.Platform): string | undefined {
  const byPath = otherProgramByPath(dir, home, platform);
  if (byPath) return byPath;
  // A virtual environment or a conda environment says so in the folder above its bin.
  const parent = path.dirname(path.resolve(dir));
  if (fs.existsSync(path.join(parent, "pyvenv.cfg")) || fs.existsSync(path.join(parent, "conda-meta"))) return "a Python environment's folder";
  return undefined;
}

/** `otherProgram` by the path alone (nothing is read). */
export function otherProgramByPath(dir: string, home: string, platform: NodeJS.Platform): string | undefined {
  const at = `${slashed(dir)}/`;
  for (const [pattern, why] of OTHER_PROGRAMS) if (pattern.test(at)) return why;
  // Under the home folder, a hidden folder is a program's own (~/.cargo/bin, ~/.lmstudio/bin), but for ~/.local/bin.
  for (const base of [...new Set([slashed(home), slashed(realOf(home))])]) {
    const caseless = platform === "darwin" || platform === "win32";
    const inside = caseless ? at.toLowerCase().startsWith(`${base.toLowerCase()}/`) : at.startsWith(`${base}/`);
    if (!inside) continue;
    const rest = at.slice(base.length + 1, -1);
    if (rest === ".local/bin") return undefined;
    if (rest.split("/").some((part) => part.startsWith("."))) return "another program's hidden folder";
  }
  return undefined;
}

function writable(dir: string): boolean {
  try {
    fs.accessSync(dir, fs.constants.W_OK | fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Whether a missing folder could be made: its nearest folder that exists may be written. */
function creatable(dir: string): boolean {
  let at = path.resolve(dir);
  while (!fs.existsSync(at)) {
    const up = path.dirname(at);
    if (up === at) return false;
    at = up;
  }
  return fs.statSync(at).isDirectory() && writable(at);
}

/** The first bytes of a file, as text; undefined when there is no file. */
function headOf(file: string): string | undefined {
  let handle: number | undefined;
  try {
    handle = fs.openSync(file, "r");
    const buffer = Buffer.alloc(512);
    const read = fs.readSync(handle, buffer, 0, buffer.length, 0);
    return buffer.subarray(0, read).toString("utf8");
  } catch {
    return undefined;
  } finally {
    if (handle !== undefined) fs.closeSync(handle);
  }
}

const commandName = (setting: CommandSetting): string => path.basename(setting.fallback.file);
const placeIn = (setting: CommandSetting, dir: string): LauncherPlace => ({ dir, file: path.join(dir, commandName(setting)) });

/** A `pinboard` in a folder that is not the app's (a file without the marker line, or anything that is not a file), or undefined. */
export function foreignIn(dir: string, setting: CommandSetting): string | undefined {
  const file = path.join(dir, commandName(setting));
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    return undefined;
  }
  if (!stat.isFile()) return file;
  return isOurs(headOf(file) ?? "") ? undefined : file;
}

export type FolderVerdict = "ok" | "not-on-path" | "missing" | "not-a-folder" | "system" | "other-program" | "not-writable" | "another-pinboard";

/** Whether the command may go in a folder by rule 1, and if not, why not. `mayCreate`: a missing folder that may be made will do (`~/.local/bin`). */
export function folderVerdict(dir: string, setting: CommandSetting, options: { mayCreate?: boolean } = {}): FolderVerdict {
  const { platform, home } = setting;
  if (isSystemFolder(dir, platform)) return "system";
  if (!onPath(dir, setting.pathValue, platform, home)) return "not-on-path";
  let stat: fs.Stats;
  try {
    stat = fs.statSync(dir);
  } catch {
    if (!options.mayCreate) return "missing";
    if (otherProgram(dir, home, platform)) return "other-program";
    return creatable(dir) ? "ok" : "not-writable";
  }
  if (!stat.isDirectory()) return "not-a-folder";
  const real = realOf(dir);
  if (isSystemFolder(real, platform)) return "system";
  if (otherProgram(dir, home, platform) || otherProgram(real, home, platform)) return "other-program";
  if (!writable(dir)) return "not-writable";
  if (foreignIn(dir, setting)) return "another-pinboard";
  return "ok";
}

// ---------------------------------------------------------------------------------------------
// The shell's settings file

export type KnownShell = "zsh" | "bash" | "fish";

export interface ProfileTarget {
  shell: KnownShell;
  /** The settings file the line goes in. */
  file: string;
  /** The line that puts the folder on the PATH. */
  line: string;
  /** What is written: the line between the marker lines, with a comment that says who wrote it. */
  block: string;
}

/** A shell's name from its path (`/bin/zsh` → `zsh`; a login shell's `-zsh` too). */
export function shellName(shell: string | undefined): string {
  return path.basename(shell ?? "").replace(/^-/, "");
}

/**
 * The settings file the app adds its line to, for the person's shell:
 *
 * - **zsh: `~/.zprofile`.** zsh reads it in every login shell, interactive or not, after the
 *   system's `/etc/zprofile` (where macOS's `path_helper` sets the PATH, so a line here stays in
 *   front). On macOS every window of Terminal, iTerm and an editor's terminal is a login shell, an
 *   agent's commands run in a login shell (`zsh -lc …`), and the app reads the PATH from one. Not
 *   `.zshrc`: it is read only by interactive shells, so an agent's `zsh -lc` would not find the
 *   command. Not `.zshenv`: it runs before `path_helper` reorders the PATH, and in every script.
 *   An interactive shell that is not a login shell inherits the PATH from the login shell above it.
 * - **bash: `~/.bash_profile` when it exists, else `~/.bash_login` when that exists, else
 *   `~/.profile`.** A bash login shell (every terminal window on macOS) reads only the first of these
 *   three that exists: a line in `.profile` is never read when there is a `.bash_profile`, and
 *   creating a `.bash_profile` would make bash stop reading the person's `.profile`. `.profile` is
 *   also what `sh` reads.
 * - **fish: `~/.config/fish/conf.d/pinboard.fish`**, a file of the app's own: fish reads every file
 *   of conf.d in every shell, login or not.
 * - Any other shell: undefined (the app shows the line to copy).
 */
export function profileTarget(setting: CommandSetting, dir: string = setting.fallback.dir): ProfileTarget | undefined {
  if (setting.platform === "win32") return undefined;
  const home = setting.home;
  const name = shellName(setting.shell);
  const under = tilde(dir, home, setting.platform);
  const shownDir = under.startsWith("~/") ? `$HOME/${under.slice(2)}` : under === "~" ? "$HOME" : dir;
  const comment = `# Added by Pinboard Desktop, so that terminals find the pinboard command in ${under}. The app removes these lines when you remove the command.`;
  let file: string;
  let line: string;
  if (name === "zsh") {
    file = path.join(home, ".zprofile");
    line = `export PATH="${shownDir}:$PATH"`;
  } else if (name === "bash") {
    file = [".bash_profile", ".bash_login"].map((entry) => path.join(home, entry)).find((entry) => fs.existsSync(entry)) ?? path.join(home, ".profile");
    line = `export PATH="${shownDir}:$PATH"`;
  } else if (name === "fish") {
    file = path.join(home, ".config", "fish", "conf.d", "pinboard.fish");
    line = `fish_add_path --path "${shownDir}"`;
  } else return undefined;
  return { shell: name, file, line, block: [SHELL_MARKERS.start, comment, line, SHELL_MARKERS.end].join("\n") };
}

/** Every settings file the app may have added its line to (any shell): where Remove the line looks. */
export function profileFiles(setting: CommandSetting): string[] {
  if (setting.platform === "win32") return [];
  const home = setting.home;
  return [".zprofile", ".bash_profile", ".bash_login", ".profile", path.join(".config", "fish", "conf.d", "pinboard.fish")].map((entry) => path.join(home, entry));
}

/** The lines the app added, in which file: each settings file that holds the app's block. */
export function linesAdded(setting: CommandSetting): Array<{ file: string; block: string }> {
  const out: Array<{ file: string; block: string }> = [];
  for (const file of profileFiles(setting)) {
    try {
      const block = blockIn(readText(realFile(file)), SHELL_MARKERS);
      if (block !== undefined) out.push({ file, block });
    } catch {
      // A file that cannot be read holds nothing the app can show.
    }
  }
  return out;
}

function linePresent(profile: ProfileTarget | undefined): boolean {
  if (!profile) return false;
  try {
    return blockIn(readText(realFile(profile.file)), SHELL_MARKERS) !== undefined;
  } catch {
    return false;
  }
}

/** Why the app may not write a settings file (the file, or its folder, is not the person's to write), or undefined. */
function profileProblem(file: string, home: string, platform: NodeJS.Platform): string | undefined {
  const target = realFile(file);
  const shown = tilde(file, home, platform);
  if (fs.existsSync(target)) {
    try {
      fs.accessSync(target, fs.constants.W_OK);
    } catch {
      return `${shown} is read-only for you, so Pinboard leaves it as it is.`;
    }
    if (!writable(path.dirname(target))) return `The folder that holds ${shown} is read-only for you, so Pinboard leaves the file as it is.`;
    return undefined;
  }
  return creatable(path.dirname(target)) ? undefined : `${shown} cannot be made: its folder is read-only for you.`;
}

// ---------------------------------------------------------------------------------------------
// The plan

export type CommandHow = "path" | "line" | "advice";

export interface CommandPlan {
  /** Where the command is, or goes. */
  place: LauncherPlace;
  /** How a new terminal finds it there: the folder is on the PATH; the app's line; or a line the person adds. */
  how: CommandHow;
  /** The line the app adds (or added: change "same"), when `how` is "line". */
  profile?: ProfileTarget & { change: BlockChange };
  /** The line to copy, when `how` is "advice". */
  advice?: PathAdvice;
  /** Why the app does not add the line itself, when it says. */
  adviceReason?: string;
  /** A `pinboard` that is not the app's, earlier on the PATH than `place`: a terminal runs that one. */
  shadow?: string;
}

export interface OwnLauncher {
  place: LauncherPlace;
  text: string;
}

/** The folders where the app looks for its own launcher: the candidates and the fallback (never a system folder: the app writes nothing there, so it does not look there either). */
export function commandFolders(setting: CommandSetting): string[] {
  const out: string[] = [];
  for (const dir of [...setting.candidates, setting.fallback.dir]) {
    if (isSystemFolder(dir, setting.platform) || out.some((entry) => samePath(entry, dir, setting.platform))) continue;
    out.push(dir);
  }
  return out;
}

/** The app's own launchers (the marker line), in any of its folders. */
export function ownLaunchers(setting: CommandSetting): OwnLauncher[] {
  const out: OwnLauncher[] = [];
  for (const dir of commandFolders(setting)) {
    const place = placeIn(setting, dir);
    let text: string;
    try {
      if (!fs.statSync(place.file).isFile()) continue;
      text = fs.readFileSync(place.file, "utf8");
    } catch {
      continue;
    }
    if (isOurs(text)) out.push({ place, text });
  }
  return out;
}

/**
 * The first program named `name` on the PATH a terminal gets (`setting.pathValue`, the login
 * shell's), as a terminal would run it: a file that may be run (on Windows, `name.exe`, `.cmd`,
 * `.bat` or `.com`). Undefined when there is none. It reads the folders of that PATH only, and runs
 * nothing.
 */
export function findOnPath(name: string, setting: CommandSetting): string | undefined {
  const names = setting.platform === "win32" ? [".exe", ".cmd", ".bat", ".com"].map((extension) => `${name}${extension}`) : [name];
  for (const entry of pathEntries(setting.pathValue, setting.platform, setting.home)) {
    for (const file of names.map((candidate) => path.join(entry, candidate))) {
      let stat: fs.Stats;
      try {
        stat = fs.statSync(file);
      } catch {
        continue;
      }
      if (stat.isFile() && (setting.platform === "win32" || (stat.mode & 0o111) !== 0)) return file;
    }
  }
  return undefined;
}

/** A `pinboard` that is not the app's, in a folder that comes before `dir` on the PATH, or undefined (also when `dir` is not on it). */
export function shadowOf(dir: string, setting: CommandSetting): string | undefined {
  const entries = pathEntries(setting.pathValue, setting.platform, setting.home);
  const at = entries.findIndex((entry) => samePath(entry, dir, setting.platform));
  if (at < 0) return undefined;
  const names = setting.platform === "win32" ? ["pinboard.exe", "pinboard.cmd", "pinboard.bat", "pinboard.com"] : ["pinboard"];
  for (const entry of entries.slice(0, at)) {
    if (samePath(entry, dir, setting.platform)) break;
    for (const name of names) {
      const file = path.join(entry, name);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(file);
      } catch {
        continue;
      }
      if (!stat.isFile() || (setting.platform !== "win32" && (stat.mode & 0o111) === 0)) continue;
      if (!isOurs(headOf(file) ?? "")) return file;
    }
  }
  return undefined;
}

function pathPlan(setting: CommandSetting, dir: string): CommandPlan {
  const shadow = shadowOf(dir, setting);
  return { place: placeIn(setting, dir), how: "path", ...(shadow ? { shadow } : {}) };
}

function advicePlan(setting: CommandSetting, profile: ProfileTarget | undefined, reason?: string): CommandPlan {
  const advice: PathAdvice = profile
    ? { how: `Add this line at the end of ${tilde(profile.file, setting.home, setting.platform)}, then open a new terminal:`, line: profile.line }
    : pathAdvice(setting.fallback.dir, setting.platform, setting.home, setting.shell);
  return { place: setting.fallback, how: "advice", advice, ...(reason ? { adviceReason: reason } : {}) };
}

function linePlan(setting: CommandSetting, profile: ProfileTarget): CommandPlan {
  const problem = profileProblem(profile.file, setting.home, setting.platform);
  if (problem) return advicePlan(setting, profile, problem);
  try {
    const change = blockChangeOf(profile.file, profile.block, SHELL_MARKERS);
    const shadow = change === "same" ? shadowOf(setting.fallback.dir, setting) : undefined;
    return { place: setting.fallback, how: "line", profile: { ...profile, change }, ...(shadow ? { shadow } : {}) };
  } catch (error) {
    if (error instanceof BlockRefusal) return advicePlan(setting, profile, error.message);
    throw error;
  }
}

/** Where the command is or goes, and how terminals find it there (the rules at the top). */
export function planCommand(setting: CommandSetting, own: OwnLauncher[] = ownLaunchers(setting)): CommandPlan {
  const profile = profileTarget(setting);
  const withLine = linePresent(profile);
  const fallback = (dir: string): boolean => samePath(dir, setting.fallback.dir, setting.platform);
  const verdictOf = (dir: string): FolderVerdict => folderVerdict(dir, setting, { mayCreate: fallback(dir) });
  // The app's launcher stays where it is while that place still does.
  for (const launcher of own) {
    if (fallback(launcher.place.dir) && withLine && profile) return linePlan(setting, profile);
    if (verdictOf(launcher.place.dir) === "ok") return pathPlan(setting, launcher.place.dir);
  }
  // The line the app added before.
  if (withLine && profile) return linePlan(setting, profile);
  // Rule 1: a folder the terminal already searches.
  for (const dir of commandFolders(setting)) if (verdictOf(dir) === "ok") return pathPlan(setting, dir);
  // Rule 2: the line, added by the app.
  if (profile) return linePlan(setting, profile);
  return advicePlan(setting, undefined);
}

// ---------------------------------------------------------------------------------------------
// What the app's command is now

export interface CommandState {
  plan: CommandPlan;
  /** The app's launcher as it is: where (at the plan's place when it is there), whether it is as this copy of the app writes it, whether a new terminal finds it. */
  installed?: { place: LauncherPlace; text: string; current: boolean; found: boolean | "unknown" };
  /** A `pinboard` that is not the app's, at the plan's place: nothing is written over it. */
  foreign?: string;
  /** The lines the app added to settings files. */
  lines: Array<{ file: string; block: string }>;
  /** What Install would do: install it, repair it (rewrite, move, add the line), or nothing. */
  action?: "install" | "repair";
}

export function commandState(setting: CommandSetting, text: string): CommandState {
  const own = ownLaunchers(setting);
  const plan = planCommand(setting, own);
  const lines = linesAdded(setting);
  const atPlan = own.find((launcher) => samePath(launcher.place.file, plan.place.file, setting.platform));
  const mine = atPlan ?? own[0];
  const foreign = atPlan ? undefined : foreignIn(plan.place.dir, setting);
  if (!mine) return { plan, lines, ...(foreign ? { foreign } : { action: "install" as const }) };
  const profile = profileTarget(setting);
  const found: boolean | "unknown" = onPath(mine.place.dir, setting.pathValue, setting.platform, setting.home)
    ? true
    : samePath(mine.place.dir, setting.fallback.dir, setting.platform) && linePresent(profile)
      ? true
      : setting.pathKnown === false || setting.pathValue === undefined
        ? "unknown"
        : false;
  const installed = { place: mine.place, text: mine.text, current: mine.text === text, found };
  const repair =
    !installed.current ||
    own.length > 1 ||
    !samePath(mine.place.file, plan.place.file, setting.platform) ||
    (plan.how === "line" && plan.profile?.change !== "same") ||
    (found !== true && plan.how !== "advice");
  return { plan, installed, lines, ...(foreign ? { foreign } : {}), ...(repair && !foreign ? { action: "repair" as const } : {}) };
}

/** A time as a date of this computer's clock (YYYY-MM-DD): the day the person lived it, not UTC's. */
export function localDate(iso: string): string {
  const time = new Date(iso);
  if (Number.isNaN(time.getTime())) return iso.slice(0, 10);
  const two = (value: number): string => String(value).padStart(2, "0");
  return `${time.getFullYear()}-${two(time.getMonth() + 1)}-${two(time.getDate())}`;
}

/** The plan with its paths as the app's pages show them (`~/…`). */
export function planShown(plan: CommandPlan, setting: CommandSetting): CommandPlanShown {
  const shown = (file: string): string => tilde(file, setting.home, setting.platform);
  return {
    fileShown: shown(plan.place.file),
    dirShown: shown(plan.place.dir),
    how: plan.how,
    ...(plan.profile ? { line: { fileShown: shown(plan.profile.file), block: plan.profile.block, change: plan.profile.change } } : {}),
    ...(plan.advice ? { advice: plan.advice } : {}),
    ...(plan.adviceReason ? { adviceReason: plan.adviceReason } : {})
  };
}

/** What the command's screen shows: the state, the copy the command runs when this one leaves it, and the last repair. */
export function commandInfo(setting: CommandSetting, wanted: string, self: AppSelf, record: CommandRecord, exists?: (file: string) => boolean): LauncherInfo {
  const shown = (file: string): string => tilde(file, setting.home, setting.platform);
  const state = commandState(setting, wanted);
  const verdict = state.installed && !state.installed.current ? repairVerdict(state.installed.text, wanted, self, setting.platform, exists) : undefined;
  const repaired = record.read().repaired;
  const installed = state.installed;
  const byLine = installed !== undefined && state.plan.how === "line" && state.plan.profile?.change === "same" && samePath(installed.place.file, state.plan.place.file, setting.platform);
  return {
    plan: planShown(state.plan, setting),
    ...(installed
      ? { installed: { fileShown: shown(installed.place.file), dirShown: shown(installed.place.dir), current: installed.current, found: installed.found, ...(installed.found === true ? { via: byLine ? ("line" as const) : ("path" as const) } : {}) } }
      : {}),
    ...(verdict?.kind === "leave" ? { otherCopy: verdict.runs ? shown(verdict.runs.runtime) : "another copy of Pinboard" } : {}),
    ...(state.foreign ? { foreign: shown(state.foreign) } : {}),
    ...(state.plan.shadow ? { shadow: shown(state.plan.shadow) } : {}),
    lines: state.lines.map((entry) => ({ fileShown: shown(entry.file), block: entry.block })),
    ...(repaired ? { repaired: { on: localDate(repaired.at), why: repaired.why } } : {}),
    ...(state.action ? { action: state.action } : {})
  };
}

// ---------------------------------------------------------------------------------------------
// Install, repair, remove

export interface CommandDone {
  /** What was written, in words (paths under the home folder as ~/…). */
  said: string[];
  /** The settings file the line was added to, now. */
  lineAdded?: string;
  /** The settings file the app created for its line (deleted again when the line goes and nothing else is in it). */
  created?: string;
}

/** Installs the command as planned: the launcher (never over a `pinboard` that is not the app's), the line when the plan adds one, and the app's other launchers removed. */
export function installCommand(setting: CommandSetting, text: string, plan: CommandPlan = planCommand(setting)): CommandDone {
  const shown = (file: string): string => tilde(file, setting.home, setting.platform);
  const said: string[] = [];
  const result = installLauncher(plan.place, text, setting.platform);
  if (result !== "same") said.push(`The pinboard command, in ${shown(plan.place.file)}.`);
  const done: CommandDone = { said };
  if (plan.how === "line" && plan.profile && plan.profile.change !== "same") {
    const change = writeBlock(plan.profile.file, plan.profile.block, SHELL_MARKERS);
    if (change !== "same") {
      done.lineAdded = plan.profile.file;
      said.push(`${shown(plan.profile.file)}: one line, so that terminals find pinboard in ${shown(plan.place.dir)}.`);
    }
    if (change === "create") done.created = realFile(plan.profile.file);
  }
  for (const other of ownLaunchers(setting)) {
    if (samePath(other.place.file, plan.place.file, setting.platform)) continue;
    fs.rmSync(other.place.file, { force: true });
    said.push(`${shown(other.place.file)}: removed; the command is in ${shown(plan.place.dir)} now.`);
  }
  return done;
}

/** Removes the app's line from every settings file that holds it, and nothing else; a file the app created and that is empty then is deleted. */
export function removeLines(setting: CommandSetting, record: CommandRecord): { said: string[]; failed: string[] } {
  const shown = (file: string): string => tilde(file, setting.home, setting.platform);
  const said: string[] = [];
  const failed: string[] = [];
  const created = record.read().createdFiles;
  for (const entry of linesAdded(setting)) {
    const real = realFile(entry.file);
    const ours = created.some((file) => samePath(file, real, setting.platform)) || path.basename(entry.file) === "pinboard.fish";
    try {
      const result = removeBlock(entry.file, ours, SHELL_MARKERS);
      if (result.deleted) {
        record.dropCreated(real);
        said.push(`${shown(entry.file)}: deleted (Pinboard had made it for its line, and nothing else was in it).`);
      } else if (result.removed) said.push(`${shown(entry.file)}: Pinboard's line removed; the rest of the file is as it was.`);
    } catch (error) {
      failed.push(`${shown(entry.file)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { said, failed };
}

/** Removes the command: the app's launchers (the marker line; never another program's `pinboard`), and the line the app added. */
export function removeCommand(setting: CommandSetting, record: CommandRecord): { said: string[]; failed: string[] } {
  const shown = (file: string): string => tilde(file, setting.home, setting.platform);
  const said: string[] = [];
  const failed: string[] = [];
  for (const launcher of ownLaunchers(setting)) {
    try {
      fs.rmSync(launcher.place.file);
      said.push(`${shown(launcher.place.file)}: removed.`);
    } catch (error) {
      failed.push(`${shown(launcher.place.file)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const lines = removeLines(setting, record);
  return { said: [...said, ...lines.said], failed: [...failed, ...lines.failed] };
}

// ---------------------------------------------------------------------------------------------
// The launcher repairs itself when the app moved

/** The running app: its runtime and bundled command, and whether it is a packed app or the sources (`npm start`). */
export interface AppSelf {
  runtime: string;
  cli: string;
  packed: boolean;
}

export type RepairWhy = "moved" | "another-copy";

export type RepairVerdict = { kind: "same" } | { kind: "rewrite"; why?: RepairWhy } | { kind: "leave"; runs?: LauncherTarget };

/**
 * What the app does at start with a launcher of its own that it finds (the marker line):
 *
 * - As this app writes it now: nothing.
 * - It runs this same app, with other words (another list of workspaces, an older form of the
 *   launcher): written again, quietly; nothing is recorded.
 * - The app it runs is gone (its runtime or its command file is missing: the app was moved, or
 *   removed): written again for this app, and recorded ("the app had moved").
 * - It runs another copy that still exists:
 *   - a packed app takes it over (a newer copy, or a copy moved while the old one stays; the copy
 *     the person opened last wins), recorded ("another copy of the app ran it");
 *   - the sources (`npm start`) leave it as it is: a developer running the sources must not break
 *     the command of the app that is installed (nor of another checkout). The command's screen says
 *     which copy it runs, and Install takes it over by hand.
 *
 * A launcher whose text the app cannot read back is rewritten by a packed app and left by the sources.
 */
export function repairVerdict(existing: string, wanted: string, self: AppSelf, platform: NodeJS.Platform, exists: (file: string) => boolean = (file) => fs.existsSync(file)): RepairVerdict {
  if (existing === wanted) return { kind: "same" };
  const runs = launcherTargetOf(existing, platform);
  if (!runs) return self.packed ? { kind: "rewrite" } : { kind: "leave" };
  if (samePath(runs.runtime, self.runtime, platform) && samePath(runs.cli, self.cli, platform)) return { kind: "rewrite" };
  if (!exists(runs.runtime) || !exists(runs.cli)) return { kind: "rewrite", why: "moved" };
  return self.packed ? { kind: "rewrite", why: "another-copy" } : { kind: "leave", runs };
}

/** At start: each launcher of the app's, repaired by `repairVerdict`. Returns what was rewritten. */
export function repairLaunchers(setting: CommandSetting, wanted: string, self: AppSelf, exists?: (file: string) => boolean): Array<{ file: string; why?: RepairWhy }> {
  const out: Array<{ file: string; why?: RepairWhy }> = [];
  for (const launcher of ownLaunchers(setting)) {
    const verdict = repairVerdict(launcher.text, wanted, self, setting.platform, exists);
    if (verdict.kind !== "rewrite") continue;
    installLauncher(launcher.place, wanted, setting.platform);
    out.push({ file: launcher.place.file, ...(verdict.why ? { why: verdict.why } : {}) });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// What the app remembers about the command (its user-data folder, command.json)

export interface CommandRecordData {
  /** The settings files the app created for its line (real paths). */
  createdFiles: string[];
  /** The last time the app repaired its launcher at start, and why. */
  repaired?: { at: string; why: RepairWhy; file: string };
}

export const COMMAND_FILE = "command.json";
const COMMAND_SCHEMA = "pinboard.desktop.command/1";

export class CommandRecord {
  public readonly file: string;

  public constructor(userData: string) {
    this.file = path.join(userData, COMMAND_FILE);
  }

  public read(): CommandRecordData {
    const value = readJsonFile(this.file);
    const entry = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
    const createdFiles = Array.isArray(entry.createdFiles) ? entry.createdFiles.filter((file): file is string => typeof file === "string") : [];
    const repaired = entry.repaired as Record<string, unknown> | undefined;
    const valid = typeof repaired === "object" && repaired !== null && typeof repaired.at === "string" && (repaired.why === "moved" || repaired.why === "another-copy") && typeof repaired.file === "string";
    return { createdFiles, ...(valid ? { repaired: { at: repaired.at as string, why: repaired.why as RepairWhy, file: repaired.file as string } } : {}) };
  }

  private write(data: CommandRecordData): void {
    writeJsonFile(this.file, { schema: COMMAND_SCHEMA, ...data });
  }

  public noteCreated(file: string): void {
    const data = this.read();
    if (!data.createdFiles.includes(file)) this.write({ ...data, createdFiles: [...data.createdFiles, file] });
  }

  public dropCreated(file: string): void {
    const data = this.read();
    if (data.createdFiles.includes(file)) this.write({ ...data, createdFiles: data.createdFiles.filter((entry) => entry !== file) });
  }

  public noteRepaired(repaired: { at: string; why: RepairWhy; file: string }): void {
    this.write({ ...this.read(), repaired });
  }
}
