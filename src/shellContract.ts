import type { FirstMessage } from "./agents.js";
import type { PathAdvice } from "./launcher.js";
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

export interface LauncherInfo {
  state: "missing" | "ours" | "foreign";
  /** The app's own, as it would write it now (not another copy's). */
  current: boolean;
  fileShown: string;
  dirShown: string;
  /** Whether a terminal finds it: true, false, or unknown (the PATH could not be read). */
  onPath: boolean | "unknown";
  advice?: PathAdvice;
}

export interface Result {
  ok: boolean;
  /** The workspace it concerns. */
  id?: string;
  done: string[];
  failed: string[];
  messages: FirstMessage[];
  launcher?: LauncherInfo;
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
