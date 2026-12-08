import fs from "node:fs";
import path from "node:path";
import {
  addressedTo,
  agentsGuide,
  isPackageGuide,
  boardConfigProblems,
  cardProblemsOnBoard,
  cursorPath,
  decisionOf,
  readBoard,
  readBoardConfig,
  readEvents,
  readSchedules,
  splitText,
  withBoardLock,
  writeBoardConfig,
  writeFileAtomic,
  type BoardConfig,
  type BoardContext,
  type Participant
} from "@codelead/pinboard/core";

/**
 * Changes to a board's board.json that the core has no function for: its participants (an agent
 * joins or leaves a workspace) and its name. Each is made through the core's own reader and writer
 * (`readBoardConfig`, `writeBoardConfig`, which keeps unknown keys and the line endings), under the
 * board's lock (`withBoardLock`), and only when the core's own check (`boardConfigProblems`) finds
 * nothing wrong with the result: never by editing the file's text.
 *
 * AGENTS.md follows the rule of the core's `addReadyColumn`: when it is still the package's text for
 * the board as it was (`isPackageGuide`), it is written again from the board as it is now, naming the
 * same command it named (CodeLead's section comes and goes with the participant `codelead`); a guide
 * someone changed is left as it is.
 */
export type GuideChange = "written" | "kept" | "unchanged" | "missing";

/** The commands a guide may name: the package's own (`pinboard`, what the app's boards get) and CodeLead's. */
const COMMANDS = ["pinboard", "codelead board"];

/**
 * The command a guide the package wrote names, or undefined for a guide someone changed. A text of an
 * earlier edition names its command where it says how to get help (`(\`pinboard --help\`)`); the
 * package's text from before the command was a parameter names CodeLead's.
 */
export function guideCommand(text: string, config: BoardConfig): string | undefined {
  for (const command of COMMANDS) if (text === agentsGuide(config, { command })) return command;
  if (!isPackageGuide(text, config)) return undefined;
  return COMMANDS.find((command) => text.includes(`(\`${command} --help\`)`)) ?? "codelead board";
}

function guideAfter(ctx: BoardContext, before: BoardConfig, after: BoardConfig): GuideChange {
  const file = path.join(ctx.dir, "AGENTS.md");
  let current: string;
  try {
    current = fs.readFileSync(file, "utf8");
  } catch {
    return "missing";
  }
  const { text, eol, bom } = splitText(current);
  const command = guideCommand(text, before);
  if (command === undefined) return "kept";
  const next = agentsGuide(after, { command });
  if (text === next) return "unchanged";
  const body = eol === "\r\n" ? next.replace(/\n/g, "\r\n") : next;
  writeFileAtomic(file, bom ? `\uFEFF${body}` : body);
  return "written";
}

function write(ctx: BoardContext, change: (config: BoardConfig) => BoardConfig | undefined): { changed: boolean; guide: GuideChange } {
  return withBoardLock(ctx.dir, () => {
    const file = readBoardConfig(ctx.dir);
    const next = change(file.config);
    if (next === undefined) return { changed: false, guide: "unchanged" as GuideChange };
    const problems = boardConfigProblems(next);
    if (problems.length > 0) throw new Error(`board.json would not be valid: ${problems.join("; ")}. Nothing was written.`);
    writeBoardConfig(ctx.dir, file, next);
    return { changed: true, guide: guideAfter(ctx, file.config, next) };
  });
}

/** Adds participants a board does not have yet (by id); those it has are left as they are. */
export function addParticipants(ctx: BoardContext, wanted: readonly Participant[]): { added: string[]; guide: GuideChange } {
  let added: string[] = [];
  const { guide } = write(ctx, (config) => {
    const fresh = wanted.filter((entry) => !config.participants.some((kept) => kept.id === entry.id));
    added = fresh.map((entry) => entry.id);
    return fresh.length === 0 ? undefined : { ...config, participants: [...config.participants, ...fresh.map((entry) => ({ ...entry }))] };
  });
  return { added, guide };
}

/**
 * Why a participant must stay on the board: what on the board names it, in words; undefined when
 * nothing does. The board's history (its cards, comments, decisions and log) is never rewritten, and
 * the core counts a card, a comment, an event, a cursor or a schedule by someone who is not a
 * participant as a problem of the board (validateBoard), so a participant named by any of them stays.
 * A card is read with the core's own rule (`cardProblemsOnBoard`, with and without the participant).
 */
export function whyParticipantStays(ctx: BoardContext, id: string): string | undefined {
  const { config } = readBoardConfig(ctx.dir);
  for (const { event } of readEvents(ctx.dir).events) {
    if (event.by === id) return "it wrote on the board";
    if (addressedTo(event).includes(id)) return "a comment on the board is addressed to it";
    const decision = decisionOf(event);
    if (decision && typeof decision === "object" && (decision as { by?: unknown }).by === id) return "it is named in a decision";
  }
  const without: BoardConfig = { ...config, participants: config.participants.filter((entry) => entry.id !== id) };
  const view = readBoard(ctx);
  const ids = new Set(view.cards.map((card) => String(card.id)));
  for (const card of view.cards) {
    if (cardProblemsOnBoard(card, without, ids).length > cardProblemsOnBoard(card, config, ids).length) return `card #${card.id} names it`;
  }
  if (fs.existsSync(cursorPath(ctx.dir, id))) return "it has checked the board already";
  for (const loaded of readSchedules(ctx.dir)) if (loaded.schedule?.made.by === id) return "it made a schedule";
  return undefined;
}

/** Takes an agent off the board's participants when nothing on the board names it; otherwise leaves board.json as it is and says why. */
export function removeParticipant(ctx: BoardContext, id: string): { removed: boolean; stays?: string; guide: GuideChange } {
  const stays = whyParticipantStays(ctx, id);
  if (stays !== undefined) return { removed: false, stays, guide: "unchanged" };
  let removed = false;
  const { guide } = write(ctx, (config) => {
    const entry = config.participants.find((kept) => kept.id === id);
    if (!entry || entry.kind !== "agent") return undefined;
    removed = true;
    return { ...config, participants: config.participants.filter((kept) => kept.id !== id) };
  });
  return { removed, guide };
}

/** Gives the board another name (board.json's `name`). */
export function renameBoard(ctx: BoardContext, name: string): boolean {
  return write(ctx, (config) => (config.name === name ? undefined : { ...config, name })).changed;
}
