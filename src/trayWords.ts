import type { TrayCounts } from "./counts.js";

/**
 * The words of the menu bar's item (macOS) or the tray's icon (Windows), from the two counts:
 *
 * - `title`: beside the icon in the macOS menu bar, short ("2 for you · 1 to decide"), empty when
 *   nothing waits (the icon alone);
 * - `tooltip`: on hover, everywhere; the only words a Windows tray icon can carry;
 * - `lines`: the first two lines of its menu, in full sentences.
 */
export interface TrayWords {
  title: string;
  tooltip: string;
  lines: [string, string];
}

/** What the app knows of the board it shows: nothing open, being read, read, or refused by the server. */
export type TrayState = { kind: "none" } | { kind: "reading"; name: string } | { kind: "counted"; name: string; counts: TrayCounts } | { kind: "problem"; name: string; problem: string };

/** A Windows tray icon's tooltip holds at most 127 characters. */
export const TOOLTIP_LIMIT = 127;

export function addressedLine(count: number): string {
  if (count === 0) return "No card is addressed to you";
  return count === 1 ? "1 card is addressed to you" : `${count} cards are addressed to you`;
}

export function decisionsLine(count: number): string {
  if (count === 0) return "No decision waits on you";
  return count === 1 ? "1 decision waits on you" : `${count} decisions wait on you`;
}

export function shortTitle(counts: TrayCounts): string {
  const parts: string[] = [];
  if (counts.addressed > 0) parts.push(`${counts.addressed} for you`);
  if (counts.decisions > 0) parts.push(`${counts.decisions} to decide`);
  return parts.join(" · ");
}

function limited(text: string): string {
  return text.length <= TOOLTIP_LIMIT ? text : `${text.slice(0, TOOLTIP_LIMIT - 1)}…`;
}

export function trayWords(state: TrayState): TrayWords {
  switch (state.kind) {
    case "none":
      return { title: "", tooltip: "Pinboard: no board is open", lines: ["No board is open", "Open a board folder to see what waits on you"] };
    case "reading":
      return { title: "", tooltip: limited(`Pinboard · ${state.name}: reading the board`), lines: ["Reading the board…", ""] };
    case "problem":
      return { title: "!", tooltip: limited(`Pinboard · ${state.name}: the board cannot be read`), lines: ["The board cannot be read", limited(state.problem)] };
    case "counted": {
      const title = shortTitle(state.counts);
      return {
        title,
        tooltip: limited(`Pinboard · ${state.name}: ${title === "" ? "nothing waits on you" : title}`),
        lines: [addressedLine(state.counts.addressed), decisionsLine(state.counts.decisions)]
      };
    }
  }
}
