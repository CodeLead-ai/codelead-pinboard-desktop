/**
 * Every sentence the app gives an agent, in one place, so that it can be edited here and nowhere
 * else: the block written into the file an agent reads at the start of a session (CLAUDE.md, a root
 * AGENTS.md) in each project of a workspace, and the first message the person sends it. agents.ts
 * says which agent gets which.
 *
 * The block holds no path of this computer, so that it is true in every clone: in a project that
 * does not hold the board, the agent asks the `pinboard` command where the board is
 * (`pinboard where`; the command the app installs knows the workspaces, launcherCli.ts).
 *
 * The block sits between the two marker lines below. The app writes it, replaces it in place, and
 * removes it; the text around it is never touched (markedBlock.ts).
 */

/** The line that opens the app's block in an agent's file. */
export const BLOCK_START = "<!-- pinboard:start -->";
/** The line that closes it. */
export const BLOCK_END = "<!-- pinboard:end -->";

/** What the words of one agent in one project depend on. */
export interface AgentPlace {
  /** The agent's participant id. */
  id: string;
  /** The workspace's name (the board's name). */
  workspace: string;
  /** The project's name: its cards' tag `repo:<name>`. */
  project: string;
  /** Whether this project's folder holds the board (`docs/pinboard`, or `docs/codelead/board` for a board made before, in it). */
  holdsBoard: boolean;
  /**
   * The board's folder, relative to the project that holds it, in `/` form (`docs/pinboard`, or
   * `docs/codelead/board` for a board made before): what the note and the first message name. A
   * project that does not hold the board asks `pinboard where` instead.
   */
  boardFolder?: string;
  /**
   * Whether the board's AGENTS.md names CodeLead's commands (`codelead board …`): a board CodeLead or
   * an older package made. A board the app makes names `pinboard …` by itself.
   */
  codeleadGuide?: boolean;
}

/** The block's text between the markers. */
/** The guide's path the words name for a project that holds the board, or undefined when they ask `pinboard where`. */
function guidePath(place: AgentPlace): string | undefined {
  if (!place.holdsBoard || place.boardFolder === undefined) return undefined;
  return place.boardFolder === "" || place.boardFolder === "." ? "AGENTS.md" : `${place.boardFolder}/AGENTS.md`;
}

export function blockBody(place: AgentPlace): string {
  const guide = guidePath(place);
  const read = guide !== undefined
    ? `- Read \`${guide}\` once per session.`
    : "- Run `pinboard where`: it prints the board's folder. Read the `AGENTS.md` in that folder once per session.";
  return [
    "## Pinboard",
    "",
    `This project, \`${place.project}\`, is part of the Pinboard workspace "${place.workspace}": the board where the person and their coding agents keep tasks, questions and decisions.`,
    "",
    read,
    `- Take part as \`${place.id}\`.`,
    `- Run \`pinboard check --as ${place.id}\` at the start of a session and whenever the person asks.`,
    `- Tag the cards about this project \`repo:${place.project}\` (\`pinboard new … --tag repo:${place.project}\`).`,
    ...(place.codeleadGuide ? ["- Where that AGENTS.md says `codelead board`, run `pinboard`."] : [])
  ].join("\n");
}

/** The whole block, markers included, with `\n` line endings (markedBlock.ts turns them into the file's own). */
export function blockText(place: AgentPlace): string {
  return `${BLOCK_START}\n${blockBody(place)}\n${BLOCK_END}`;
}

/** The first message for an agent told by its file (Claude Code, Codex) or by nothing yet (OpenClaw). */
export function readTheBoardMessage(place: AgentPlace): string {
  const guide = guidePath(place);
  return guide !== undefined
    ? `Read ${guide} and check the board as ${place.id}: run \`pinboard check --as ${place.id}\`.`
    : `Run \`pinboard where\`, read the AGENTS.md in the folder it prints, and check the board as ${place.id}: run \`pinboard check --as ${place.id}\`.`;
}

/**
 * CodeLead reads boards by itself (`codelead board …`): its first "message" is the command to run in
 * the project. In a project that does not hold the board it is told where the board is: by the
 * `pinboard` command on macOS and Linux, by the folder itself on Windows (cmd has no `$(…)`).
 */
export function codeleadFirstCommand(place: AgentPlace, boardDir: string, platform: NodeJS.Platform = process.platform): string {
  if (place.holdsBoard) return "codelead board check --as codelead";
  return platform === "win32" ? `codelead board check --as codelead --board "${boardDir}"` : 'codelead board check --as codelead --board "$(pinboard where)"';
}

/** One line per agent: what the app does for it (New workspace, step 2). */
export const WHAT_THE_APP_DOES = {
  claude: "Adds a short note about the board to CLAUDE.md, which Claude Code reads at the start of every session.",
  codex: "Adds the same note to AGENTS.md at the project's root, which Codex reads at the start of every session.",
  codelead: "Writes no file: CodeLead reads the board by itself.",
  openclaw: "Adds OpenClaw to the board. No file is written for it yet."
} as const;

/** Where the person pastes the first message (New workspace, step 4, and Manage). */
export const WHERE_TO_PASTE = {
  claude: "Paste it in Claude Code, in a session started in this project's folder.",
  codex: "Paste it in Codex, in a session started in this project's folder.",
  codelead: "Run it in a terminal, in this project's folder.",
  openclaw: "Paste it in OpenClaw's chat for this project."
} as const;
