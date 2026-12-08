import { codeleadFirstCommand, readTheBoardMessage, WHAT_THE_APP_DOES, WHERE_TO_PASTE, type AgentPlace } from "./agentWords.js";

/**
 * The agents the app knows, as data: adding one is one entry here (and its words in agentWords.ts).
 *
 * Every agent becomes a participant of the workspace's board, once (`{ id, kind: "agent", name }` in
 * board.json). What else the app does for it, in each project of the workspace, is its setup:
 * - `file-block`: a marked block in a file at the project's root that the agent reads at the start of
 *   every session (created when missing; markedBlock.ts);
 * - `native`: the agent reads boards by itself; nothing is written;
 * - `participant-only`: nothing is written in this version.
 */
export type AgentSetup = { kind: "file-block"; file: string } | { kind: "native" } | { kind: "participant-only" };

/** Where an agent's first message is for: one project of a workspace. */
export interface MessagePlace {
  workspace: string;
  project: string;
  holdsBoard: boolean;
  /** The board folder, for a command that must name it (CodeLead on Windows). */
  boardDir: string;
  /** The board folder relative to the project that holds it (`docs/pinboard`), which the words name there. */
  boardFolder?: string;
  platform?: NodeJS.Platform;
}

/** What the person sends the agent first: a message to paste in its chat, or a command to run. */
export interface FirstMessage {
  agent: string;
  agentName: string;
  project: string;
  kind: "message" | "command";
  text: string;
  /** One line on where it goes. */
  where: string;
}

export interface AgentEntry {
  /** Its participant id on the board. */
  id: string;
  /** Its participant name, and the name the app shows. */
  name: string;
  setup: AgentSetup;
  /** One line on what the app does for it. */
  does: string;
  first(place: MessagePlace): FirstMessage;
}

const placeOf = (id: string, place: MessagePlace): AgentPlace => ({
  id,
  workspace: place.workspace,
  project: place.project,
  holdsBoard: place.holdsBoard,
  ...(place.boardFolder !== undefined ? { boardFolder: place.boardFolder } : {})
});

function message(id: string, name: string, where: string): (place: MessagePlace) => FirstMessage {
  return (place) => ({ agent: id, agentName: name, project: place.project, kind: "message", text: readTheBoardMessage(placeOf(id, place)), where });
}

export const AGENTS: readonly AgentEntry[] = [
  { id: "claude", name: "Claude Code", setup: { kind: "file-block", file: "CLAUDE.md" }, does: WHAT_THE_APP_DOES.claude, first: message("claude", "Claude Code", WHERE_TO_PASTE.claude) },
  { id: "codex", name: "Codex", setup: { kind: "file-block", file: "AGENTS.md" }, does: WHAT_THE_APP_DOES.codex, first: message("codex", "Codex", WHERE_TO_PASTE.codex) },
  {
    id: "codelead",
    name: "CodeLead",
    setup: { kind: "native" },
    does: WHAT_THE_APP_DOES.codelead,
    first: (place) => ({
      agent: "codelead",
      agentName: "CodeLead",
      project: place.project,
      kind: "command",
      text: codeleadFirstCommand(placeOf("codelead", place), place.boardDir, place.platform),
      where: WHERE_TO_PASTE.codelead
    })
  },
  { id: "openclaw", name: "OpenClaw", setup: { kind: "participant-only" }, does: WHAT_THE_APP_DOES.openclaw, first: message("openclaw", "OpenClaw", WHERE_TO_PASTE.openclaw) }
];

export function agentOf(id: string): AgentEntry | undefined {
  return AGENTS.find((entry) => entry.id === id);
}

/** The agent offered only where it is: CodeLead, the publisher's own agent (not released yet). */
export const CODELEAD_ID = "codelead";

/** What decides whether the app offers CodeLead. */
export interface Offer {
  /** Whether the `codelead` command is on the PATH of the person's terminal on this computer. */
  codeleadInstalled: boolean;
  /** The agents of the workspace's board (its participants' ids), when there is a board. */
  onBoard?: readonly string[];
}

/** Whether the app offers an agent: every agent, except CodeLead where the `codelead` command is not installed and the board does not have it. */
export function offers(agent: Pick<AgentEntry, "id">, offer: Offer): boolean {
  if (agent.id !== CODELEAD_ID) return true;
  return offer.codeleadInstalled || (offer.onBoard ?? []).includes(CODELEAD_ID);
}

/** The agents the app offers (New workspace, Add an agent): Claude Code, Codex, OpenClaw, and CodeLead only where it is (`offers`). */
export function offeredAgents(offer: Offer): AgentEntry[] {
  return AGENTS.filter((agent) => offers(agent, offer));
}

/** The file an agent's block goes in, relative to a project's folder; undefined when it has none. */
export function blockFileOf(agent: AgentEntry): string | undefined {
  return agent.setup.kind === "file-block" ? agent.setup.file : undefined;
}

/**
 * The seam for a later "Send it for me": waking an agent with its first message. No agent can be
 * woken in this version, so every kind answers that it is not available, and no process is started.
 */
export type SendResult = { sent: true } | { sent: false; reason: string };

export const NOT_AVAILABLE = "Sending the first message for you is not available yet: copy it and paste it yourself.";

const SENDERS: Record<AgentSetup["kind"], (agent: AgentEntry, message: FirstMessage, projectFolder: string) => SendResult> = {
  "file-block": () => ({ sent: false, reason: NOT_AVAILABLE }),
  native: () => ({ sent: false, reason: NOT_AVAILABLE }),
  "participant-only": () => ({ sent: false, reason: NOT_AVAILABLE })
};

export function sendFirstMessage(agent: AgentEntry, message: FirstMessage, projectFolder: string): SendResult {
  return SENDERS[agent.setup.kind](agent, message, projectFolder);
}
