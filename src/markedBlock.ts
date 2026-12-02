import fs from "node:fs";
import path from "node:path";
import { splitText, writeFileAtomic } from "@codelead/pinboard/core";
import { BLOCK_END, BLOCK_START } from "./agentWords.js";

/**
 * The app's block in a file an agent reads (CLAUDE.md, a root AGENTS.md): the lines between
 * `<!-- pinboard:start -->` and `<!-- pinboard:end -->`, each marker a line of its own.
 *
 * - Written at the end of the file, after a blank line, and never over other text.
 * - Replaced in place when the file has it already.
 * - Removed with the blank line the app put before it; the text around it stays as it was.
 * - A file whose markers do not pair (a start without its end, two blocks) is left alone: the
 *   change is refused in words.
 *
 * The file's line endings (CRLF or LF) and its byte order mark are kept.
 */
export type BlockChange = "create" | "append" | "replace" | "same";

type Found = { kind: "none" } | { kind: "one"; start: number; end: number } | { kind: "broken"; reason: string };

/** The lines of a text without its final line break, and whether it had one. */
function linesOf(text: string): { lines: string[]; final: boolean } {
  if (text === "") return { lines: [], final: false };
  const final = text.endsWith("\n");
  const lines = (final ? text.slice(0, -1) : text).split("\n");
  return { lines, final };
}

function find(lines: string[]): Found {
  const starts = lines.flatMap((line, index) => (line.trim() === BLOCK_START ? [index] : []));
  const ends = lines.flatMap((line, index) => (line.trim() === BLOCK_END ? [index] : []));
  if (starts.length === 0 && ends.length === 0) return { kind: "none" };
  if (starts.length === 1 && ends.length === 1 && starts[0]! < ends[0]!) return { kind: "one", start: starts[0]!, end: ends[0]! };
  if (starts.length > 1 || ends.length > 1) return { kind: "broken", reason: `it holds more than one ${BLOCK_START} … ${BLOCK_END} block` };
  return { kind: "broken", reason: `its ${BLOCK_START} and ${BLOCK_END} lines do not pair` };
}

export class BlockRefusal extends Error {}

/** Whether a file's text holds the app's block (a broken pair reads as none). */
export function hasBlock(text: string | undefined): boolean {
  return text !== undefined && find(linesOf(splitText(text).text).lines).kind === "one";
}

/** The text with the block written in (`block` with `\n` line endings, markers included). Throws BlockRefusal for markers that do not pair. */
export function withBlock(existing: string | undefined, block: string, fileName = "the file"): { text: string; change: BlockChange } {
  if (existing === undefined) return { text: `${block}\n`, change: "create" };
  const { text, eol, bom } = splitText(existing);
  const { lines, final } = linesOf(text);
  const found = find(lines);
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
export function withoutBlock(existing: string, fileName = "the file"): { text: string; removed: boolean } {
  const { text, eol, bom } = splitText(existing);
  const { lines, final } = linesOf(text);
  const found = find(lines);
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

/** What writing the block would do to a file, without writing. */
export function blockChangeOf(file: string, block: string): BlockChange {
  return withBlock(readText(realFile(file)), block, path.basename(file)).change;
}

/** Writes the block into a file (created when missing). */
export function writeBlock(file: string, block: string): BlockChange {
  const target = realFile(file);
  const { text, change } = withBlock(readText(target), block, path.basename(file));
  if (change !== "same") writeFileAtomic(target, text);
  return change;
}

/**
 * Removes the block from a file. The file itself is deleted only when the app created it
 * (`createdByApp`) and nothing but white space is left in it.
 */
export function removeBlock(file: string, createdByApp: boolean): { removed: boolean; deleted: boolean } {
  const target = realFile(file);
  const existing = readText(target);
  if (existing === undefined) return { removed: false, deleted: false };
  const { text, removed } = withoutBlock(existing, path.basename(file));
  if (!removed) return { removed: false, deleted: false };
  if (createdByApp && text.replace(/^﻿/, "").trim() === "") {
    fs.rmSync(target);
    return { removed: true, deleted: true };
  }
  writeFileAtomic(target, text);
  return { removed: true, deleted: false };
}

/** What removing the block would do, without writing. */
export function blockRemovalOf(file: string, createdByApp: boolean): { removes: boolean; deletes: boolean } {
  const existing = readText(realFile(file));
  if (existing === undefined) return { removes: false, deletes: false };
  const { text, removed } = withoutBlock(existing, path.basename(file));
  return { removes: removed, deletes: removed && createdByApp && text.replace(/^﻿/, "").trim() === "" };
}
