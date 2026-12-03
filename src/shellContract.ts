import type { FirstMessage } from "./agents.js";
import type { PathAdvice } from "./launcher.js";
import type { BlockChange } from "./markedBlock.js";
import type { Preview } from "./workspaceSetup.js";

/**
 * What the app's own page (the list of workspaces, New workspace, Manage; src/shell) and the main
 * process say to each other, through the preload's one bridge (preload.ts): the page calls a method
 * by name (`call`), and the main process sends it the state and its requests. Only types here: the
 * page imports nothing of Node.
 */
export const CALL = "pinboard:call";
export const STATE = "pinboard:state";
export const REQUEST = "pinboard:request";

/** Where the window's layout puts the board: beside the list (260 px), or under the strip that holds the list's button when the list is hidden. */
export const SIDEBAR_WIDTH = 260;
export const STRIP_HEIGHT = 40;

/** What waits on the person in a workspace: the tray's two counts. */
export type Waiting = { kind: "reading" } | { kind: "counted"; addressed: number; decisions: number } | { kind: "problem"; reason: string };

export interface WorkspaceRow {
  id: string;
  name: string;
  projects: number;
  open: boolean;
  waiting: Waiting;
}

/** What the window shows beside the list when it is not a board. */
export type Content =
  | { kind: "board" }
  | { kind: "loading"; name: string }
  | { kind: "empty" }
  | { kind: "choose" }
  | { kind: "problem"; title: string; reason: string; id?: string };

export interface AgentChoice {
  id: string;
  name: string;
  does: string;
}

export interface ShellState {
  platform: string;
  collapsed: boolean;
  rows: WorkspaceRow[];
  openId?: string;
  content: Content;
  agents: AgentChoice[];
}

/** What the main process asks the page to show. */
export type ShellRequest = { kind: "new-workspace"; folder?: FolderInfo } | { kind: "add-existing" } | { kind: "manage"; id: string } | { kind: "command" };

export interface FolderInfo {
  folder: string;
  folderShown: string;
  /** The workspace's name made from the folder. */
  name: string;
  /** The first project's name made from the folder (its cards' tag repo:<name>). */
  projectName: string;
  /** The board already there, when there is one. */
  board?: { name: string; dirShown: string };
  /** Why the folder cannot be used, in words. */
  problem?: string;
}

export interface NewWorkspaceInput {
  folder: string;
  name: string;
  projectName: string;
  agents: string[];
  launcher: boolean;
}

/** Where the `pinboard` command goes, and how terminals find it there (commandPlace.ts), with paths as the page shows them. */
export interface CommandPlanShown {
  fileShown: string;
  dirShown: string;
  /** "path": the folder is one the terminal already searches; "line": the app's line in a settings file; "advice": a line the person adds. */
  how: "path" | "line" | "advice";
  /** The block the app writes (or wrote: change "same") in the settings file, when `how` is "line". */
  line?: { fileShown: string; block: string; change: BlockChange };
  /** The line to copy, when `how` is "advice". */
  advice?: PathAdvice;
  /** Why the app does not add the line itself. */
  adviceReason?: string;
}

export interface LauncherInfo {
  plan: CommandPlanShown;
  /** The app's command as it is: where, whether it is as this copy writes it, whether a terminal opened now finds it (true, false, or unknown: the PATH could not be read). */
  installed?: { fileShown: string; dirShown: string; current: boolean; found: boolean | "unknown"; via?: "path" | "line" };
  /** The command runs another copy of the app that still exists, and this copy (run from its sources) leaves it so: that copy's runtime. */
  otherCopy?: string;
  /** A `pinboard` that is not the app's where the app's would go: it stays as it is. */
  foreign?: string;
  /** A `pinboard` that is not the app's, earlier on the PATH: a terminal runs that one. */
  shadow?: string;
  /** The lines the app added to settings files. */
  lines: Array<{ fileShown: string; block: string }>;
  /** When the app last repaired its command at start (a date, YYYY-MM-DD), and why. */
  repaired?: { on: string; why: "moved" | "another-copy" };
  /** What Install would do: install it, or repair it (write it again, move it, add the line). */
  action?: "install" | "repair";
}

export interface Result {
  ok: boolean;
  /** The workspace it concerns. */
  id?: string;
  done: string[];
  failed: string[];
  messages: FirstMessage[];
  launcher?: LauncherInfo;
  /** The settings file the app added its line to, now (so terminals opened before do not find the command yet). */
  lineAdded?: string;
}

export interface ProjectAgent {
  id: string;
  name: string;
  /** The agent's text in this project: there, not there, or nothing to write for this agent. */
  text: "present" | "missing" | "none";
  file?: string;
  message: FirstMessage;
}

export interface ProjectDetails {
  name: string;
  folder: string;
  folderShown: string;
  holdsBoard: boolean;
  missing: boolean;
  /** Whether the folder sits in the board's workspace folder, so that a card can cite its files as <name>:<path>. */
  citable: boolean;
  agents: ProjectAgent[];
}

export interface WorkspaceDetails {
  id: string;
  name: string;
  boardShown: string;
  person: string;
  /** The board's workspace folder (board.json's `workspace`, or the parent of the folder that holds the board). */
  workspaceFolderShown: string;
  agents: Array<{ id: string; name: string; known: boolean }>;
  addable: AgentChoice[];
  projects: ProjectDetails[];
}

export interface ShellMethods {
  ready(): { state: ShellState; requests: ShellRequest[] };
  open(id: string): boolean;
  openOnBoard(id: string, project: string): boolean;
  chooseFolder(): FolderInfo | null;
  previewWorkspace(input: NewWorkspaceInput): Preview;
  createWorkspace(input: NewWorkspaceInput): Result;
  details(id: string): WorkspaceDetails | { problem: string };
  rename(id: string, name: string): Result;
  reveal(folder: string): void;
  previewProject(id: string, folder: string, name: string): Preview;
  addProject(id: string, folder: string, name: string): Result;
  removeProject(id: string, folder: string): Result;
  previewAgent(id: string, agent: string): Preview;
  addAgent(id: string, agent: string): Result;
  previewRemoveAgent(id: string, agent: string): Preview;
  removeAgent(id: string, agent: string): Result;
  previewText(id: string, folder: string, agent: string, on: boolean): Preview;
  setText(id: string, folder: string, agent: string, on: boolean): Result;
  forget(id: string): Result;
  copy(text: string): void;
  launcher(): LauncherInfo;
  installLauncher(): Result;
  removeLauncherLine(): Result;
  removeLauncher(): Result;
  cover(covered: boolean): void;
  collapse(collapsed: boolean): void;
}

export type MethodName = keyof ShellMethods;

/** The bridge the preload gives the page as `window.pinboard`. */
export interface Bridge {
  call<M extends MethodName>(method: M, ...args: Parameters<ShellMethods[M]>): Promise<ReturnType<ShellMethods[M]>>;
  onState(listener: (state: ShellState) => void): void;
  onRequest(listener: (request: ShellRequest) => void): void;
}
