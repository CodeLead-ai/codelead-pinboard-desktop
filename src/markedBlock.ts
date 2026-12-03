import fs from "node:fs";
import path from "node:path";
import { splitText, writeFileAtomic } from "@codelead/pinboard/core";
import { BLOCK_END, BLOCK_START } from "./agentWords.js";

/**
 * The app's block in a file it shares with the person: the lines between two marker lines, each
 * marker a line of its own. Two kinds of file have one:
 *
 * - a file an agent reads (CLAUDE.md, a root AGENTS.md), between `<!-- pinboard:start -->` and
 *   `<!-- pinboard:end -->` (NOTE_MARKERS, the default);
 * - a shell's settings file (~/.zprofile, ~/.bash_profile, ~/.profile, a file of fish's conf.d),
 *   between `# pinboard:start` and `# pinboard:end` (SHELL_MARKERS; commandPlace.ts).
 *
 * - Written at the end of the file, after a blank line, and never over other text.
 * - Replaced in place when the file has it already.
 * - Removed with the blank line the app put before it; the text around it stays as it was.
 * - A file whose markers do not pair (a start without its end, two blocks) is left alone: the
 *   change is refused in words.
 *
 * The file's line endings (CRLF or LF), its byte order mark and its permissions are kept, and a write
 * goes through a symbolic link to the file it names (the link stays a link).
 */
export type BlockChange = "create" | "append" | "replace" | "same";

/** The two marker lines of a block. */
export interface Markers {
  start: string;
  end: string;
}

/** The markers of the agents' note (CLAUDE.md, AGENTS.md). */
export const NOTE_MARKERS: Markers = { start: BLOCK_START, end: BLOCK_END };
/** The markers of the line the app adds to a shell's settings file. */
export const SHELL_MARKERS: Markers = { start: "# pinboard:start", end: "# pinboard:end" };

type Found = { kind: "none" } | { kind: "one"; start: number; end: number } | { kind: "broken"; reason: string };

/** The lines of a text without its final line break, and whether it had one. */
function linesOf(text: string): { lines: string[]; final: boolean } {
  if (text === "") return { lines: [], final: false };
  const final = text.endsWith("\n");
  const lines = (final ? text.slice(0, -1) : text).split("\n");
  return { lines, final };
}

function find(lines: string[], markers: Markers): Found {
  const starts = lines.flatMap((line, index) => (line.trim() === markers.start ? [index] : []));
  const ends = lines.flatMap((line, index) => (line.trim() === markers.end ? [index] : []));
  if (starts.length === 0 && ends.length === 0) return { kind: "none" };
  if (starts.length === 1 && ends.length === 1 && starts[0]! < ends[0]!) return { kind: "one", start: starts[0]!, end: ends[0]! };
  if (starts.length > 1 || ends.length > 1) return { kind: "broken", reason: `it holds more than one ${markers.start} … ${markers.end} block` };
  return { kind: "broken", reason: `its ${markers.start} and ${markers.end} lines do not pair` };
}

export class BlockRefusal extends Error {}

/** Whether a file's text holds the app's block (a broken pair reads as none). */
export function hasBlock(text: string | undefined, markers: Markers = NOTE_MARKERS): boolean {
  return text !== undefined && find(linesOf(splitText(text).text).lines, markers).kind === "one";
}

/** The app's block in a text (markers included, `\n` line endings), or undefined when there is none (or the markers do not pair). */
export function blockIn(text: string | undefined, markers: Markers = NOTE_MARKERS): string | undefined {
  if (text === undefined) return undefined;
  const { lines } = linesOf(splitText(text).text);
  const found = find(lines, markers);
  return found.kind === "one" ? lines.slice(found.start, found.end + 1).join("\n") : undefined;
}

/** The text with the block written in (`block` with `\n` line endings, markers included). Throws BlockRefusal for markers that do not pair. */
export function withBlock(existing: string | undefined, block: string, fileName = "the file", markers: Markers = NOTE_MARKERS): { text: string; change: BlockChange } {
  if (existing === undefined) return { text: `${block}\n`, change: "create" };
  const { text, eol, bom } = splitText(existing);
  const { lines, final } = linesOf(text);
  const found = find(lines, markers);
  const join = (body: string): string => {
    const withEol = eol === "\r\n" ? body.replace(/\n/g, "\r\n") : body;
    return bom ? `﻿${withEol}` : withEol;
  };
  if (found.kind === "broken") throw new BlockRefusal(`${fileName} was left as it is: ${found.reason}. Fix it by hand, then try again.`);
  if (found.kind === "one") {
    const next = [...lines.slice(0, found.start), ...block.split("\n"), ...lines.slice(found.end + 1)];
    const body = `${next.join("\n")}${final ? "\n" : ""}`;
    return body === text ? { text: existing, change: "same" } : { text: join(body), change: "replace" };
  }
  if (text.trim() === "") return { text: join(`${block}\n`), change: "append" };
  return { text: join(`${text}${final ? "" : "\n"}\n${block}\n`), change: "append" };
}

/** The text without the block, and whether there was one. Throws BlockRefusal for markers that do not pair. */
export function withoutBlock(existing: string, fileName = "the file", markers: Markers = NOTE_MARKERS): { text: string; removed: boolean } {
  const { text, eol, bom } = splitText(existing);
  const { lines, final } = linesOf(text);
  const found = find(lines, markers);
  if (found.kind === "broken") throw new BlockRefusal(`${fileName} was left as it is: ${found.reason}. Fix it by hand, then try again.`);
  if (found.kind === "none") return { text: existing, removed: false };
  const before = lines.slice(0, found.start);
  const after = lines.slice(found.end + 1);
  let body: string;
  if (after.length === 0) {
    while (before.length > 0 && before[before.length - 1]!.trim() === "") before.pop();
    body = before.length > 0 ? `${before.join("\n")}\n` : "";
  } else {
    // The blank line the app put before the block goes with it.
    if (before.length > 0 && before[before.length - 1]!.trim() === "" && after[0]!.trim() === "") before.pop();
    else if (before.length === 0 && after[0]!.trim() === "") after.shift();
    body = `${[...before, ...after].join("\n")}${final ? "\n" : ""}`;
  }
  const withEol = eol === "\r\n" ? body.replace(/\n/g, "\r\n") : body;
  return { text: bom && body !== "" ? `﻿${withEol}` : withEol, removed: true };
}

/** A file's text, or undefined when there is none. */
export function readText(file: string): string | undefined {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** The file a write goes to: through a symbolic link to the file it names (a CLAUDE.md that links to AGENTS.md stays a link). */
export function realFile(file: string): string {
  try {
    return fs.realpathSync(file);
  } catch {
    return path.resolve(file);
  }
}

/** Writes a whole file through a temporary file and a rename, keeping the permissions the file had (a ~/.zprofile kept private stays private). */
function writeKeepingMode(target: string, text: string): void {
  let mode: number | undefined;
  try {
    mode = fs.statSync(target).mode & 0o7777;
  } catch {
    mode = undefined;
  }
  writeFileAtomic(target, text);
  if (mode !== undefined && process.platform !== "win32" && (fs.statSync(target).mode & 0o7777) !== mode) fs.chmodSync(target, mode);
}

/** What writing the block would do to a file, without writing. */
export function blockChangeOf(file: string, block: string, markers: Markers = NOTE_MARKERS): BlockChange {
  return withBlock(readText(realFile(file)), block, path.basename(file), markers).change;
}

/** Writes the block into a file (created when missing). */
export function writeBlock(file: string, block: string, markers: Markers = NOTE_MARKERS): BlockChange {
  const target = realFile(file);
  const { text, change } = withBlock(readText(target), block, path.basename(file), markers);
  if (change !== "same") writeKeepingMode(target, text);
  return change;
}

/**
 * Removes the block from a file. The file itself is deleted only when the app created it
 * (`createdByApp`) and nothing but white space is left in it.
 */
export function removeBlock(file: string, createdByApp: boolean, markers: Markers = NOTE_MARKERS): { removed: boolean; deleted: boolean } {
  const target = realFile(file);
  const existing = readText(target);
  if (existing === undefined) return { removed: false, deleted: false };
  const { text, removed } = withoutBlock(existing, path.basename(file), markers);
  if (!removed) return { removed: false, deleted: false };
  if (createdByApp && text.replace(/^﻿/, "").trim() === "") {
    fs.rmSync(target);
    return { removed: true, deleted: true };
  }
  writeKeepingMode(target, text);
  return { removed: true, deleted: false };
}

/** What removing the block would do, without writing. */
export function blockRemovalOf(file: string, createdByApp: boolean, markers: Markers = NOTE_MARKERS): { removes: boolean; deletes: boolean } {
  const existing = readText(realFile(file));
  if (existing === undefined) return { removes: false, deletes: false };
  const { text, removed } = withoutBlock(existing, path.basename(file), markers);
  return { removes: removed, deletes: removed && createdByApp && text.replace(/^﻿/, "").trim() === "" };
}
