import fs from "node:fs";
import path from "node:path";
import { BOARD_FOLDERS, findRepositoryRoot, projectNameRefusal } from "@codelead/pinboard/core";
import { readJsonFile, writeJsonFile } from "./jsonFile.js";
import { parseRecent, RECENT_FILE, sameFolder } from "./recentBoards.js";

/**
 * The workspaces the app knows: what its list shows, in the app's user-data folder
 * (`workspaces.json`), never in a board's files nor in anything that is committed: the folders are
 * this computer's.
 *
 * A workspace is a board (its folder, `docs/pinboard` in its first project, or `docs/codelead/board` for a board made before, is its key), as the
 * package has it (`pinboard init` names a board `<folder>-workspace`). Its projects are folders, the
 * repositories the person works in, each with a name: the tag `repo:<name>` its cards carry, which
 * is how the board page's project selector knows a project. The first project is the folder that
 * holds the board; it stays first, and cannot be removed while the workspace is in the list.
 *
 * The list keeps the order workspaces were added in (the newest on top), so that a row does not move
 * when it is opened; `recent()` orders them by when they were last opened, for File → Open Recent.
 *
 * The first time there is no workspaces.json, the boards of `recent-boards.json` (the app's list
 * before workspaces) become workspaces of one project each, most recent first; that file is left as
 * it is and not read again.
 */
export interface WorkspaceProject {
  /** Its name: the tag `repo:<name>` on its cards (the package's rule: projectNameRefusal). */
  name: string;
  /** Its folder on this computer, absolute: where its CLAUDE.md and root AGENTS.md go. */
  folder: string;
  /** The files in its folder the app created, relative to it ("CLAUDE.md"): removing an agent's text deletes such a file when nothing else is left in it. */
  createdFiles?: string[];
}

export interface Workspace {
  /** The board folder, absolute. */
  dir: string;
  /** The board's name (board.json's `name`) when last read. */
  name: string;
  /** When it was added to the list (UTC). */
  added: string;
  /** When it was last opened (UTC). */
  opened?: string;
  /** Its projects; the first holds the board. */
  projects: WorkspaceProject[];
}

export const WORKSPACES_FILE = "workspaces.json";
export const WORKSPACES_SCHEMA = "pinboard.desktop.workspaces/1";
/** How many workspaces File → Open Recent shows. */
export const RECENT_SHOWN = 10;

const stamp = (now: Date): string => now.toISOString().replace(/\.\d{3}Z$/, "Z");

/** The folder that holds a board folder: the one above `docs/pinboard` (or `docs/codelead/board`), else the repository the board is in, else the board folder itself. */
export function rootOfBoard(dir: string): string {
  const resolved = path.resolve(dir);
  const parts = resolved.split(/[\\/]+/);
  for (const folder of BOARD_FOLDERS) {
    const tail = folder.split("/");
    if (parts.length > tail.length && parts.slice(-tail.length).join("/") === folder) return path.resolve(resolved, ...tail.map(() => ".."));
  }
  return findRepositoryRoot(resolved) ?? resolved;
}

/** The board folder as the agents' words name it in the project that holds it: relative to that project, in `/` form (`docs/pinboard`); undefined when it is not inside it. */
export function boardFolderIn(projectFolder: string, dir: string): string | undefined {
  const relative = path.relative(path.resolve(projectFolder), path.resolve(dir));
  if (relative.startsWith("..") || path.isAbsolute(relative)) return undefined;
  return relative.split(path.sep).join("/");
}

/** A project's name made from its folder's name: the package's rule for a project (one word of letters, digits, ".", "-", "_"). */
export function defaultProjectName(folder: string): string {
  const base = path.basename(path.resolve(folder));
  const word = base
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[^A-Za-z0-9]+/, "")
    .replace(/-+$/, "")
    .slice(0, 64);
  return projectNameRefusal(word) === undefined ? word : "project";
}

/** Why a name cannot be a project's, in the package's words; undefined when it can. */
export function projectNameProblem(name: string): string | undefined {
  return projectNameRefusal(name);
}

function isProject(value: unknown): value is WorkspaceProject {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.name === "string" &&
    typeof entry.folder === "string" &&
    path.isAbsolute(entry.folder) &&
    (entry.createdFiles === undefined || (Array.isArray(entry.createdFiles) && entry.createdFiles.every((file) => typeof file === "string")))
  );
}

function isWorkspace(value: unknown): value is Workspace {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.dir === "string" &&
    path.isAbsolute(entry.dir) &&
    typeof entry.name === "string" &&
    typeof entry.added === "string" &&
    (entry.opened === undefined || typeof entry.opened === "string") &&
    Array.isArray(entry.projects)
  );
}

function cleanProject(entry: WorkspaceProject): WorkspaceProject {
  return { name: entry.name, folder: entry.folder, ...(entry.createdFiles !== undefined && entry.createdFiles.length > 0 ? { createdFiles: [...entry.createdFiles] } : {}) };
}

/**
 * The list as the file holds it: what is not a workspace is left out, and so is a second line for
 * one board, or a second project of one folder or one name. A workspace whose list has lost the
 * folder that holds its board gets it back, first.
 */
export function parseWorkspaces(value: unknown, platform: NodeJS.Platform = process.platform): Workspace[] {
  const list = typeof value === "object" && value !== null && Array.isArray((value as { workspaces?: unknown }).workspaces) ? (value as { workspaces: unknown[] }).workspaces : [];
  const out: Workspace[] = [];
  for (const entry of list) {
    if (!isWorkspace(entry) || out.some((kept) => sameFolder(kept.dir, entry.dir, platform))) continue;
    const projects: WorkspaceProject[] = [];
    for (const project of entry.projects as unknown[]) {
      if (!isProject(project) || projects.some((kept) => sameFolder(kept.folder, project.folder, platform) || kept.name === project.name)) continue;
      projects.push(cleanProject(project));
    }
    const root = rootOfBoard(entry.dir);
    const first = projects.findIndex((project) => sameFolder(project.folder, root, platform));
    if (first > 0) projects.unshift(...projects.splice(first, 1));
    else if (first < 0) {
      const name = defaultProjectName(root);
      projects.unshift({ name: projects.some((project) => project.name === name) ? `${name}-board`.slice(0, 64) : name, folder: root });
    }
    out.push({ dir: entry.dir, name: entry.name, added: entry.added, ...(entry.opened !== undefined ? { opened: entry.opened } : {}), projects });
  }
  return out;
}

/** The workspaces made from the old recent boards, most recent first: one project each, the folder that holds the board. */
export function workspacesFromRecent(value: unknown, platform: NodeJS.Platform = process.platform): Workspace[] {
  return parseRecent(value, platform).map((entry) => {
    const root = rootOfBoard(entry.dir);
    return { dir: entry.dir, name: entry.name, added: entry.opened, opened: entry.opened, projects: [{ name: defaultProjectName(root), folder: root }] };
  });
}

/** A change the store refuses, in words for the person. */
export class StoreRefusal extends Error {}

export class WorkspaceStore {
  public readonly file: string;
  private readonly recentFile: string;

  public constructor(
    userData: string,
    private readonly platform: NodeJS.Platform = process.platform
  ) {
    this.file = path.join(userData, WORKSPACES_FILE);
    this.recentFile = path.join(userData, RECENT_FILE);
  }

  public list(): Workspace[] {
    if (!fs.existsSync(this.file)) return this.migrate();
    return parseWorkspaces(readJsonFile(this.file), this.platform);
  }

  public find(dir: string): Workspace | undefined {
    return this.list().find((entry) => sameFolder(entry.dir, dir, this.platform));
  }

  /** The workspace a folder is a project of, and that project. */
  public projectAt(folder: string): { workspace: Workspace; project: WorkspaceProject } | undefined {
    for (const workspace of this.list()) {
      const project = workspace.projects.find((entry) => sameFolder(entry.folder, folder, this.platform));
      if (project) return { workspace, project };
    }
    return undefined;
  }

  /**
   * Adds a workspace on top of the list, with its first project (the folder that holds the board).
   * One already there keeps its place and its projects, and gets the name given.
   */
  public add(entry: { dir: string; name: string; project: { name: string; folder: string } }, now: Date = new Date()): Workspace {
    const list = this.list();
    const at = list.findIndex((kept) => sameFolder(kept.dir, entry.dir, this.platform));
    if (at >= 0) {
      const kept = { ...list[at]!, name: entry.name };
      list[at] = kept;
      this.write(list);
      return kept;
    }
    const elsewhere = this.projectAt(entry.project.folder);
    if (elsewhere) throw new StoreRefusal(`That folder is already the project ${elsewhere.project.name} of the workspace ${elsewhere.workspace.name}.`);
    const fresh: Workspace = { dir: path.resolve(entry.dir), name: entry.name, added: stamp(now), projects: [{ name: entry.project.name, folder: path.resolve(entry.project.folder) }] };
    this.write([fresh, ...list]);
    return fresh;
  }

  /** Why a project cannot be added to a workspace (its name or its folder taken), or undefined. */
  public projectProblem(dir: string, project: { name: string; folder: string }): string | undefined {
    const nameProblem = projectNameProblem(project.name);
    if (nameProblem) return nameProblem;
    const workspace = this.find(dir);
    if (!workspace) return "That workspace is not in the list any more.";
    if (workspace.projects.some((entry) => entry.name === project.name)) return `The workspace has a project called ${project.name} already: give this one another name.`;
    const elsewhere = this.projectAt(project.folder);
    if (elsewhere) {
      return sameFolder(elsewhere.workspace.dir, dir, this.platform)
        ? `That folder is the project ${elsewhere.project.name} of this workspace already.`
        : `That folder is already the project ${elsewhere.project.name} of the workspace ${elsewhere.workspace.name}.`;
    }
    return undefined;
  }

  public addProject(dir: string, project: { name: string; folder: string }): WorkspaceProject {
    const problem = this.projectProblem(dir, project);
    if (problem) throw new StoreRefusal(problem);
    const fresh = { name: project.name, folder: path.resolve(project.folder) };
    this.change(dir, (entry) => ({ ...entry, projects: [...entry.projects, fresh] }));
    return fresh;
  }

  /** Takes a project off the workspace's list (its folder stays as it is); the first project, which holds the board, is refused. */
  public removeProject(dir: string, folder: string): void {
    const workspace = this.find(dir);
    if (!workspace) return;
    const at = workspace.projects.findIndex((entry) => sameFolder(entry.folder, folder, this.platform));
    if (at === 0) throw new StoreRefusal(`${workspace.projects[0]!.name} holds the workspace's board, so it stays while the workspace is in the list.`);
    if (at < 0) return;
    this.change(dir, (entry) => ({ ...entry, projects: entry.projects.filter((_, index) => index !== at) }));
  }

  public opened(dir: string, name: string, now: Date = new Date()): void {
    this.change(dir, (entry) => ({ ...entry, name, opened: stamp(now) }));
  }

  public rename(dir: string, name: string): void {
    this.change(dir, (entry) => ({ ...entry, name }));
  }

  public noteCreated(dir: string, folder: string, file: string): void {
    this.changeProject(dir, folder, (project) => ({ ...project, createdFiles: [...new Set([...(project.createdFiles ?? []), file])] }));
  }

  public dropCreated(dir: string, folder: string, file: string): void {
    this.changeProject(dir, folder, (project) => {
      const rest = (project.createdFiles ?? []).filter((kept) => kept !== file);
      return rest.length > 0 ? { name: project.name, folder: project.folder, createdFiles: rest } : { name: project.name, folder: project.folder };
    });
  }

  public forget(dir: string): void {
    this.write(this.list().filter((entry) => !sameFolder(entry.dir, dir, this.platform)));
  }

  /** The workspaces opened before, the last opened first: File → Open Recent. */
  public recent(limit = RECENT_SHOWN): Workspace[] {
    return this.list()
      .filter((entry) => entry.opened !== undefined)
      .sort((left, right) => (right.opened ?? "").localeCompare(left.opened ?? ""))
      .slice(0, limit);
  }

  private change(dir: string, update: (entry: Workspace) => Workspace): void {
    const list = this.list();
    const at = list.findIndex((kept) => sameFolder(kept.dir, dir, this.platform));
    if (at < 0) return;
    list[at] = update(list[at]!);
    this.write(list);
  }

  private changeProject(dir: string, folder: string, update: (project: WorkspaceProject) => WorkspaceProject): void {
    this.change(dir, (entry) => ({ ...entry, projects: entry.projects.map((project) => (sameFolder(project.folder, folder, this.platform) ? update(project) : project)) }));
  }

  private write(list: Workspace[]): void {
    // The mark of the one migration stays, so that the old list is never read again.
    const kept = readJsonFile(this.file) as { migratedFrom?: unknown } | undefined;
    const migratedFrom = typeof kept?.migratedFrom === "string" ? { migratedFrom: kept.migratedFrom } : {};
    writeJsonFile(this.file, { schema: WORKSPACES_SCHEMA, ...migratedFrom, workspaces: list });
  }

  /** The first time: the old recent boards, once. */
  private migrate(): Workspace[] {
    const old = readJsonFile(this.recentFile);
    const list = workspacesFromRecent(old, this.platform);
    writeJsonFile(this.file, { schema: WORKSPACES_SCHEMA, ...(old !== undefined ? { migratedFrom: RECENT_FILE } : {}), workspaces: list });
    return list;
  }
}

/** A folder as the app shows it: under the home folder as `~/…`. */
export function shownPath(folder: string, home: string, platform: NodeJS.Platform = process.platform): string {
  const resolved = path.resolve(folder);
  const base = path.resolve(home);
  if (sameFolder(resolved, base, platform)) return "~";
  const caseless = platform === "win32" || platform === "darwin";
  const inside = caseless ? resolved.toLowerCase().startsWith(`${base.toLowerCase()}${path.sep}`) : resolved.startsWith(`${base}${path.sep}`);
  if (!inside) return resolved;
  const rest = resolved.slice(base.length + 1);
  return platform === "win32" ? `~\\${rest}` : `~/${rest}`;
}
