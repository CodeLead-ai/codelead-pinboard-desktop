import path from "node:path";
import { boardConfigPath, boardContext, initBoard, readBoardConfig, type Participant } from "@codelead/pinboard/core";
import { blockText } from "./agentWords.js";
import { agentOf, blockFileOf, type AgentEntry, type FirstMessage } from "./agents.js";
import { commandState, installCommand, planShown, type CommandRecord, type CommandSetting } from "./commandPlace.js";
import { blockChangeOf, blockRemovalOf, readText, realFile, removeBlock, writeBlock, type BlockChange } from "./markedBlock.js";
import { addParticipants, removeParticipant, whyParticipantStays } from "./participants.js";
import { sameFolder } from "./recentBoards.js";
import type { CommandPlanShown } from "./shellContract.js";
import { boardFolderIn, rootOfBoard, shownPath, type WorkspaceStore } from "./workspaces.js";

/**
 * What the app writes for a workspace, said before it is written and then written as said: a change
 * (a new board, a project, agents joining or leaving, the agents' text in a project's file, the
 * `pinboard` command) is first described (`describeChange`: the exact files and blocks, for the
 * screen "What will be written") and only then applied (`applyChange`), which describes it again at
 * that moment and writes what that description says. Nothing is written by a description.
 */

/** The files a new board has, as the core's `initBoard` writes them. */
export const BOARD_FILES = ["board.json", "AGENTS.md", "events.jsonl", ".gitignore", "items/", "cursors/"];

export interface SetupContext {
  store: WorkspaceStore;
  /** The home folder paths are shown under (`~/…`). */
  home: string;
  platform: NodeJS.Platform;
  /** The `pinboard` command: where it goes (the PATH, the shell, the folders; commandPlace.ts), the launcher's text this app writes, and what the app remembers of it. */
  command?: { setting: CommandSetting; text: string; record: CommandRecord };
}

/** One project of a workspace, as a change sees it: in the list already, or being added. */
interface Place {
  name: string;
  folder: string;
  holdsBoard: boolean;
}

export interface Change {
  /** The workspace's board folder. */
  dir: string;
  /** A new board there, in the first project's folder: its name and its person (the agents of `addAgents` join it at once). */
  newBoard?: { name: string; person: Participant };
  /** The workspace added to the app's list, with its first project (the folder that holds the board). */
  addWorkspace?: { name: string; project: { name: string; folder: string } };
  /** A project added to the workspace's list. */
  addProject?: { name: string; folder: string };
  /** Agents (the catalogue's ids) that join the board. */
  addAgents?: string[];
  /** An agent that leaves the board: its participant goes when nothing on the board names it. */
  removeAgent?: string;
  /** The agents' text written in projects' files (by project folder). */
  writeText?: Array<{ folder: string; agent: string }>;
  /** The agents' text removed from projects' files. */
  removeText?: Array<{ folder: string; agent: string }>;
  /** The `pinboard` command installed. */
  launcher?: boolean;
}

export type PreviewItem =
  | { kind: "board"; dirShown: string; files: string[]; name: string; participants: string[] }
  | { kind: "participants"; fileShown: string; add: string[] }
  | { kind: "participant-remove"; fileShown: string; name: string; removes: boolean; stays?: string }
  | { kind: "block"; agent: string; agentName: string; project: string; fileShown: string; change: BlockChange | "skip"; block: string; reason?: string }
  | { kind: "block-remove"; agent: string; agentName: string; project: string; fileShown: string; present: boolean; deletes: boolean }
  | { kind: "note"; text: string }
  | { kind: "launcher"; plan: CommandPlanShown; state: "missing" | "ours" | "foreign"; current: boolean; installs: boolean; foreignShown?: string }
  | { kind: "list"; text: string };

export interface Preview {
  items: PreviewItem[];
  /** What stops the change; nothing is written while there is one. */
  problems: string[];
}

export interface Applied {
  /** What was written, in words. */
  done: string[];
  /** What could not be written, in words (the rest was). */
  failed: string[];
  /** The shell's settings file the command's line was added to, now. */
  lineAdded?: string;
}

function placesOf(setup: SetupContext, change: Change): { workspace: string; places: Place[] } {
  const listed = setup.store.find(change.dir);
  const places: Place[] = listed ? listed.projects.map((project, index) => ({ name: project.name, folder: project.folder, holdsBoard: index === 0 })) : [];
  if (change.addWorkspace && places.length === 0) places.push({ ...change.addWorkspace.project, holdsBoard: true });
  if (change.addProject) places.push({ ...change.addProject, holdsBoard: false });
  const workspace = change.newBoard?.name ?? change.addWorkspace?.name ?? listed?.name ?? path.basename(change.dir);
  return { workspace, places };
}

function placeAt(places: Place[], folder: string, platform: NodeJS.Platform): Place | undefined {
  return places.find((place) => sameFolder(place.folder, folder, platform));
}

/** The participant an agent of the catalogue is. */
export function participantOfAgent(agent: AgentEntry): Participant {
  return { id: agent.id, kind: "agent", name: agent.name };
}

/** The id an existing block in a file takes part as ("Take part as `claude`"), when it says. */
function blockOwner(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  const start = text.indexOf("<!-- pinboard:start -->");
  const end = text.indexOf("<!-- pinboard:end -->");
  if (start < 0 || end < start) return undefined;
  return /Take part as `([^`]+)`/.exec(text.slice(start, end))?.[1];
}

/**
 * Whether a board's AGENTS.md names CodeLead's commands (`codelead board check`): a board CodeLead
 * made, or one the package made before its guide named the program that made the board. The agents'
 * note then tells them to run `pinboard` where the guide says `codelead board`; a board the app makes
 * names `pinboard` by itself.
 */
export function guideNamesCodelead(dir: string): boolean {
  const text = readText(path.join(dir, "AGENTS.md"));
  return text !== undefined && text.includes("codelead board check");
}

/** The agents of a board, by id; empty when there is no board yet. */
function boardAgents(dir: string): Set<string> {
  try {
    return new Set(
      readBoardConfig(dir)
        .config.participants.filter((entry) => entry.kind === "agent")
        .map((entry) => entry.id)
    );
  } catch {
    return new Set();
  }
}

export function describeChange(setup: SetupContext, change: Change): Preview {
  const items: PreviewItem[] = [];
  const problems: string[] = [];
  const shown = (file: string): string => shownPath(file, setup.home, setup.platform);
  const { workspace, places } = placesOf(setup, change);
  const codeleadGuide = change.newBoard ? false : guideNamesCodelead(change.dir);
  const agentsOf = (ids: readonly string[] | undefined): AgentEntry[] => (ids ?? []).flatMap((id) => (agentOf(id) ? [agentOf(id)!] : []));

  if (change.newBoard) {
    if (readText(boardConfigPath(change.dir)) !== undefined) problems.push(`There is a board in ${shown(change.dir)} already.`);
    items.push({
      kind: "board",
      dirShown: shown(change.dir),
      files: BOARD_FILES,
      name: change.newBoard.name,
      participants: [`${change.newBoard.person.name} (${change.newBoard.person.id}, you)`, ...agentsOf(change.addAgents).map((agent) => `${agent.name} (${agent.id})`)]
    });
  } else if (change.addAgents && change.addAgents.length > 0) {
    const have = boardAgents(change.dir);
    const fresh = agentsOf(change.addAgents).filter((agent) => !have.has(agent.id));
    if (fresh.length > 0) items.push({ kind: "participants", fileShown: shown(boardConfigPath(change.dir)), add: fresh.map((agent) => `${agent.name} (${agent.id})`) });
  }

  if (change.removeAgent) {
    const agent = agentOf(change.removeAgent);
    let stays: string | undefined;
    try {
      stays = whyParticipantStays(boardContext({ dir: change.dir }), change.removeAgent);
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
    items.push({ kind: "participant-remove", fileShown: shown(boardConfigPath(change.dir)), name: `${agent?.name ?? change.removeAgent} (${change.removeAgent})`, removes: stays === undefined, ...(stays ? { stays } : {}) });
  }

  // The text in each project: one block per file; a file two agents share (a link) or a block that names another agent is left as it is.
  const planned = new Map<string, string>();
  const silent = new Set<string>();
  for (const entry of change.writeText ?? []) {
    const agent = agentOf(entry.agent);
    const place = placeAt(places, entry.folder, setup.platform);
    if (!agent || !place) continue;
    const name = blockFileOf(agent);
    if (name === undefined) {
      if (!silent.has(agent.id)) {
        silent.add(agent.id);
        items.push({ kind: "note", text: agent.setup.kind === "native" ? `Nothing is written for ${agent.name}: it reads the board by itself.` : `Nothing is written for ${agent.name} in this version: it takes part as ${agent.id}.` });
      }
      continue;
    }
    const file = path.join(place.folder, name);
    const boardFolder = place.holdsBoard ? boardFolderIn(place.folder, change.dir) : undefined;
    const block = blockText({ id: agent.id, workspace, project: place.name, holdsBoard: place.holdsBoard, codeleadGuide, ...(boardFolder !== undefined ? { boardFolder } : {}) });
    const base = { kind: "block" as const, agent: agent.id, agentName: agent.name, project: place.name, fileShown: shown(file), block };
    const real = realFile(file);
    const twin = planned.get(real);
    if (twin !== undefined) {
      items.push({ ...base, change: "skip", reason: `${name} is the same file as ${twin} here (a link), and one note can name one agent.` });
      continue;
    }
    const owner = blockOwner(readText(real));
    if (owner !== undefined && owner !== agent.id) {
      items.push({ ...base, change: "skip", reason: `${name} holds the note for ${owner} already, and one note can name one agent.` });
      continue;
    }
    try {
      items.push({ ...base, change: blockChangeOf(file, block) });
      planned.set(real, name);
    } catch (error) {
      items.push({ ...base, change: "skip", reason: error instanceof Error ? error.message : String(error) });
    }
  }

  for (const entry of change.removeText ?? []) {
    const agent = agentOf(entry.agent);
    const place = placeAt(places, entry.folder, setup.platform);
    const name = agent ? blockFileOf(agent) : undefined;
    if (!agent || !place || name === undefined) continue;
    const file = path.join(place.folder, name);
    const created = setup.store.find(change.dir)?.projects.find((project) => sameFolder(project.folder, place.folder, setup.platform))?.createdFiles?.includes(name) ?? false;
    try {
      const removal = blockRemovalOf(file, created);
      items.push({ kind: "block-remove", agent: agent.id, agentName: agent.name, project: place.name, fileShown: shown(file), present: removal.removes, deletes: removal.deletes });
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error));
    }
  }

  if (change.addWorkspace) {
    const problem = setup.store.find(change.dir) ? undefined : setup.store.projectAt(change.addWorkspace.project.folder);
    if (problem) problems.push(`That folder is already the project ${problem.project.name} of the workspace ${problem.workspace.name}.`);
    items.push({ kind: "list", text: `The workspace ${change.addWorkspace.name} joins Pinboard's list, with ${change.addWorkspace.project.name} as its first project. The list is kept on this computer only.` });
  }
  if (change.addProject) {
    const problem = setup.store.projectProblem(change.dir, change.addProject);
    if (problem) problems.push(problem);
    items.push({ kind: "list", text: `${change.addProject.name} joins the workspace's projects, on this computer only. Its cards are the ones tagged repo:${change.addProject.name}.` });
  }

  if (change.launcher && setup.command) {
    const state = commandState(setup.command.setting, setup.command.text);
    items.push({
      kind: "launcher",
      plan: planShown(state.plan, setup.command.setting),
      state: state.foreign ? "foreign" : state.installed ? "ours" : "missing",
      current: state.installed !== undefined && state.action === undefined,
      installs: state.action !== undefined,
      ...(state.foreign ? { foreignShown: shown(state.foreign) } : {})
    });
  }
  return { items, problems };
}

/** Writes what the change's description says now; stops before writing anything when it finds a problem. */
export function applyChange(setup: SetupContext, change: Change): Applied {
  const preview = describeChange(setup, change);
  if (preview.problems.length > 0) return { done: [], failed: preview.problems };
  const done: string[] = [];
  const failed: string[] = [];
  const attempt = (what: string, work: () => string | undefined): boolean => {
    try {
      const said = work();
      if (said) done.push(said);
      return true;
    } catch (error) {
      failed.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  };
  const agents = (change.addAgents ?? []).flatMap((id) => (agentOf(id) ? [participantOfAgent(agentOf(id)!)] : []));

  if (change.newBoard) {
    const project = change.addWorkspace?.project.folder ?? rootOfBoard(change.dir);
    const made = attempt("The board", () => {
      // The guide names the commands as the app installs them: `pinboard …`.
      initBoard(boardContext({ dir: change.dir, root: project }), { name: change.newBoard!.name, participants: [change.newBoard!.person, ...agents], command: "pinboard" });
      return `The board, in ${boardFolderIn(project, change.dir) ?? shownPath(change.dir, setup.home, setup.platform)}.`;
    });
    if (!made) return { done, failed };
  } else if (agents.length > 0) {
    attempt("board.json", () => {
      const result = addParticipants(boardContext({ dir: change.dir }), agents);
      return result.added.length > 0 ? `board.json: ${result.added.join(", ")} joined.` : undefined;
    });
  }
  if (change.addWorkspace) attempt("The list", () => (setup.store.add({ dir: change.dir, name: change.addWorkspace!.name, project: change.addWorkspace!.project }), undefined));
  if (change.addProject) attempt("The list", () => (setup.store.addProject(change.dir, change.addProject!), undefined));

  for (const item of preview.items) {
    if (item.kind === "block" && item.change !== "skip" && item.change !== "same") {
      const entry = (change.writeText ?? []).find((candidate) => candidate.agent === item.agent && setup.store.find(change.dir)?.projects.some((project) => project.name === item.project && sameFolder(project.folder, candidate.folder, setup.platform)));
      const agent = agentOf(item.agent);
      const name = agent ? blockFileOf(agent) : undefined;
      if (!entry || name === undefined) continue;
      attempt(item.fileShown, () => {
        const written = writeBlock(path.join(entry.folder, name), item.block);
        if (written === "create") setup.store.noteCreated(change.dir, entry.folder, name);
        return `${item.fileShown}: the note for ${item.agentName}.`;
      });
    }
    if (item.kind === "block-remove" && item.present) {
      const entry = (change.removeText ?? []).find((candidate) => candidate.agent === item.agent && setup.store.find(change.dir)?.projects.some((project) => project.name === item.project && sameFolder(project.folder, candidate.folder, setup.platform)));
      const agent = agentOf(item.agent);
      const name = agent ? blockFileOf(agent) : undefined;
      if (!entry || name === undefined) continue;
      const created = setup.store.find(change.dir)?.projects.find((project) => sameFolder(project.folder, entry.folder, setup.platform))?.createdFiles?.includes(name) ?? false;
      attempt(item.fileShown, () => {
        const result = removeBlock(path.join(entry.folder, name), created);
        if (result.deleted) setup.store.dropCreated(change.dir, entry.folder, name);
        return result.deleted ? `${item.fileShown}: deleted (Pinboard had made it, and nothing else was in it).` : `${item.fileShown}: the note for ${item.agentName} removed.`;
      });
    }
  }

  if (change.removeAgent) {
    attempt("board.json", () => {
      const result = removeParticipant(boardContext({ dir: change.dir }), change.removeAgent!);
      return result.removed ? `board.json: ${change.removeAgent} left the board.` : `board.json: ${change.removeAgent} stays, because ${result.stays ?? "the board names it"}.`;
    });
  }

  let lineAdded: string | undefined;
  if (change.launcher && setup.command) {
    const command = setup.command;
    attempt("The pinboard command", () => {
      const result = installCommand(command.setting, command.text);
      if (result.created) command.record.noteCreated(result.created);
      lineAdded = result.lineAdded;
      done.push(...result.said);
      return undefined;
    });
  }
  return { done, failed, ...(lineAdded ? { lineAdded } : {}) };
}

/** The first messages of agents in projects of a workspace, as listed. */
export function firstMessages(setup: SetupContext, dir: string, wanted: Array<{ folder: string; agent: string }>): FirstMessage[] {
  const workspace = setup.store.find(dir);
  if (!workspace) return [];
  const out: FirstMessage[] = [];
  for (const entry of wanted) {
    const agent = agentOf(entry.agent);
    const index = workspace.projects.findIndex((project) => sameFolder(project.folder, entry.folder, setup.platform));
    if (!agent || index < 0) continue;
    const boardFolder = index === 0 ? boardFolderIn(workspace.projects[0]!.folder, workspace.dir) : undefined;
    out.push(
      agent.first({ workspace: workspace.name, project: workspace.projects[index]!.name, holdsBoard: index === 0, boardDir: workspace.dir, platform: setup.platform, ...(boardFolder !== undefined ? { boardFolder } : {}) })
    );
  }
  return out;
}
